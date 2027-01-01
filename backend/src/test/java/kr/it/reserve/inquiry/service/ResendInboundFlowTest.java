package kr.it.reserve.inquiry.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.mail.Session;
import jakarta.mail.Multipart;
import jakarta.mail.internet.MimeMessage;
import kr.it.reserve.config.ApiPaths;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.email.service.EmailService;
import kr.it.reserve.file.entity.SupportMailPhoto;
import kr.it.reserve.file.repository.SupportMailPhotoRepository;
import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.InquiryException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.converter.FormHttpMessageConverter;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.MailSendException;
import org.springframework.mock.http.MockHttpOutputMessage;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.util.LinkedMultiValueMap;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1",
        "spring.datasource.url=jdbc:h2:mem:resend-inbound;MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=5000",
        "mail.resend-inbound.enabled=true",
        "reserve.mail.delivery-ledger-enabled=true",
        "mail.resend-inbound.recipient=support@example.test",
        "mail.from=system@example.test"
})
@AutoConfigureMockMvc
class ResendInboundFlowTest {
    private static final byte[] SIGNING_KEY = "0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.US_ASCII);
    private static final String SUPPORT = "support@example.test";
    private static final String SENDER = "sender@example.test";
    private static final String MESSAGE_ID = "<original@example.test>";
    private static final String ADMIN_LIST = "/api/inquiries/admin/all";
    private static final String RESPONSE = "확인했어요.";

    @DynamicPropertySource
    static void resendSigningSecret(DynamicPropertyRegistry properties) {
        properties.add("mail.resend-inbound.signing-secret",
                () -> "whsec_" + Base64.getEncoder().encodeToString(SIGNING_KEY));
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired InquiryRepository inquiries;
    @Autowired AdminSentMailRepository sentMail;
    @Autowired MemberRepository members;
    @Autowired SupportMailPhotoRepository photos;
    @Autowired TokenProvider tokens;
    @LocalServerPort int port;
    @MockitoBean ResendReceivedMailClient client;
    @MockitoBean JavaMailSender mailSender;
    @MockitoBean EmailService emailService;
    @MockitoBean RateLimiter limiter;
    @MockitoBean ResourceRateLimiter resourceLimits;

    @BeforeEach
    void allowRequests() {
        when(limiter.tryConsume(anyString(), any(RateLimiter.Policy.class))).thenReturn(true);
    }

    @Test
    void validDeliveryIsVisibleOnlyToAdminAndReplyKeepsTheThread() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] body = envelope(id, SUPPORT, "손님 <" + SENDER + ">");
        when(client.retrieve(id)).thenReturn(Optional.of(mapper.createObjectNode().put("text", "합성 지원 문의")));

        mvc.perform(signed(ApiPaths.RESEND_INBOUND, body)).andExpect(status().isOk());
        mvc.perform(signed("/api/v1/inquiries/inbound/resend", body)).andExpect(status().isOk());
        verify(client).retrieve(id);
        verifyNoInteractions(mailSender);
        Inquiry saved = inquiry(id);

        mvc.perform(get(ADMIN_LIST)).andExpect(status().isUnauthorized());
        mvc.perform(get(ADMIN_LIST).with(actor(Role.USER))).andExpect(status().isForbidden());
        mvc.perform(get(ADMIN_LIST).param("search", SENDER).with(actor(Role.ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].id").value(saved.getId()))
                .andExpect(jsonPath("$.data.content[0].inboundEmail").value(true))
                .andExpect(jsonPath("$.data.content[0].memberEmail").value(SENDER))
                .andExpect(jsonPath("$.data.content[0].content").value("합성 지원 문의"));

        MimeMessage mail = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(mail);
        mvc.perform(reply(saved.getId(), Role.USER)).andExpect(status().isForbidden());
        mvc.perform(reply(saved.getId(), Role.ADMIN)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ANSWERED"));
        mvc.perform(reply(saved.getId(), Role.ADMIN)).andExpect(status().isConflict());

        verify(mailSender).send(mail);
        assertThat(mail.getSubject()).isEqualTo("Re: 합성 문의");
        assertThat(mail.getAllRecipients()).extracting(Object::toString).containsExactly(SENDER);
        assertThat(mail.getReplyTo()).extracting(Object::toString).containsExactly(SUPPORT);
        assertThat(mail.getHeader("In-Reply-To", null)).isEqualTo(MESSAGE_ID);
        assertThat(mail.getHeader("References", null)).isEqualTo(MESSAGE_ID);
        assertThat(sentMail.findAll()).anyMatch(sent -> sent.getToEmail().equals(SENDER) && sent.getBody().equals(RESPONSE));
    }

    @Test
    void combinesRelatedMailFromEitherBoxWithoutExposingHtmlToListsOrRepeatingAnswers() throws Exception {
        String peer = "thread@example.test";
        String rootId = "<root-thread@example.test>";
        String html = "<html><style>p{color:blue}</style><p>메일 서식</p></html>";
        Inquiry root = receiveMail(peer, rootId, html, null, null);
        String path = "/api/admin/mail/received/" + root.getId() + "/thread";
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).with(actor(Role.USER))).andExpect(status().isForbidden());
        mvc.perform(get(path).param("page", "-1").with(actor(Role.ADMIN))).andExpect(status().isBadRequest());
        mvc.perform(get(ADMIN_LIST).param("search", peer).with(actor(Role.ADMIN)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].html").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].content").value("일반 본문"));
        MimeMessage sent = new MimeMessage(Session.getInstance(new Properties()));
        MimeMessage sentAgain = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(sent, sentAgain);
        mvc.perform(reply(root.getId(), Role.ADMIN)).andExpect(status().isOk());
        String sentId = sent.getHeader("Message-ID", null);
        assertThat(sentId).isNotBlank();
        assertThat(sent.getHeader("In-Reply-To", null)).isEqualTo(rootId);
        var outbound = sentMail.findAll().stream().filter(s -> peer.equals(s.getToEmail())).findFirst().orElseThrow();
        String sentPath = "/api/admin/mail/sent/" + outbound.getId() + "/thread";
        Inquiry followUp = receiveMail(peer, "<followup@example.test>", null, sentId, rootId + " " + sentId);
        for (String route : List.of(path, sentPath, "/api/v1/admin/mail/received/" + followUp.getId() + "/thread")) {
            mvc.perform(get(route).with(actor(Role.ADMIN))).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.data.messages.length()").value(3))
                    .andExpect(jsonPath("$.data.messages[0].id").value(root.getId()))
                    .andExpect(jsonPath("$.data.messages[0].html").value(html))
                    .andExpect(jsonPath("$.data.messages[0].messageId").value(rootId))
                    .andExpect(jsonPath("$.data.messages[0].rawAvailable").value(true))
                    .andExpect(jsonPath("$.data.messages[0].reconstructedHtml").value(false))
                    .andExpect(jsonPath("$.data.messages[0].status").value("ANSWERED"))
                    .andExpect(jsonPath("$.data.messages[1].received").value(false))
                    .andExpect(jsonPath("$.data.messages[1].id").value(outbound.getId()))
                    .andExpect(jsonPath("$.data.messages[1].messageId").value(sentId))
                    .andExpect(jsonPath("$.data.messages[1].referencesHeader").value(rootId))
                    .andExpect(jsonPath("$.data.messages[1].rawAvailable").value(false))
                    .andExpect(jsonPath("$.data.messages[1].reconstructedHtml").value(false))
                    .andExpect(jsonPath("$.data.messages[1].html").value(org.hamcrest.Matchers.containsString(RESPONSE)))
                    .andExpect(jsonPath("$.data.messages[2].id").value(followUp.getId()))
                    .andExpect(jsonPath("$.data.messages[2].referencesHeader").value(rootId + " " + sentId))
                    .andExpect(jsonPath("$.data.messages[2].status").value("PENDING"))
                    .andExpect(jsonPath("$.data.hasMore").value(false));
        }
        mvc.perform(reply(followUp.getId(), Role.ADMIN)).andExpect(status().isOk());
        assertThat(sentAgain.getHeader("In-Reply-To", null)).isEqualTo("<followup@example.test>");
        assertThat(sentAgain.getHeader("References", null)).isEqualTo(rootId + " " + sentId + " <followup@example.test>");
        mvc.perform(reply(followUp.getId(), Role.ADMIN)).andExpect(status().isConflict());
        verify(mailSender, times(2)).send(any(MimeMessage.class));

        // 발송 공급자가 Message-ID를 바꿔도 이전 수신 식별자가 References에 남으면 연결된다.
        Inquiry rewritten = receiveMail(peer, "<after-rewrite@example.test>", null, "<relay@example.test>", rootId);
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(jsonPath("$.data.messages[4].id").value(rewritten.getId()));
        outbound.softDelete();
        sentMail.saveAndFlush(outbound);
        mvc.perform(get(sentPath).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(jsonPath("$.data.messages.length()").value(4));
        sentMail.deleteById(outbound.getId());
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(jsonPath("$.data.messages.length()").value(4));
    }

    @Test
    void aReplyToAnAdminComposedMessageJoinsOnlyItsRecipient() throws Exception {
        MimeMessage mail = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(mail);
        String peer = "compose-thread@example.test";
        mvc.perform(post("/api/admin/mail/compose").with(actor(Role.ADMIN)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("toEmail", peer, "subject", "합성 제목",
                                "body", "안녕하세요.", "marketing", false))))
                .andExpect(status().isOk());
        String parent = mail.getHeader("Message-ID", null);
        assertThat(parent).isNotBlank();
        assertThat(mail.getHeader("In-Reply-To", null)).isNull();
        var sent = sentMail.findAll().stream().filter(s -> peer.equals(s.getToEmail())).findFirst().orElseThrow();
        receiveMail("external@example.test", "<unrelated@example.test>", null, parent, null);
        Inquiry followUp = receiveMail(peer, "<reply-to-compose@example.test>", null, parent, null);
        mvc.perform(get("/api/admin/mail/sent/{id}/thread", sent.getId()).with(actor(Role.ADMIN)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.messages.length()").value(2))
                .andExpect(jsonPath("$.data.messages[0].id").value(sent.getId()))
                .andExpect(jsonPath("$.data.messages[0].html").value(org.hamcrest.Matchers.containsString("안녕하세요.")))
                .andExpect(jsonPath("$.data.messages[1].id").value(followUp.getId()));
    }

    @Test
    void doesNotMergeBySubjectSpoofedReferencesOrConflictingParents() throws Exception {
        String peer = "same-subject@example.test";
        Inquiry root = receiveMail(peer, "<one@example.test>", null, null, null);
        receiveMail(peer, "<two@example.test>", null, null, null);
        receiveMail("someone-else@example.test", "<three@example.test>", null, "<one@example.test>", null);
        receiveMail(peer, "<four@example.test>", null, "<one@example.test>", "<two@example.test>");
        String path = "/api/admin/mail/received/" + root.getId() + "/thread";
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(jsonPath("$.data.messages.length()").value(1));

        for (int i = 0; i < 6; i++) {
            receiveMail(peer, "<more-" + i + "@example.test>", null, "<one@example.test>", null);
        }
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(jsonPath("$.data.messages.length()").value(6))
                .andExpect(jsonPath("$.data.hasMore").value(true));
        mvc.perform(get(path).param("page", "1").with(actor(Role.ADMIN)))
                .andExpect(jsonPath("$.data.messages.length()").value(1))
                .andExpect(jsonPath("$.data.messages[0].id").value(root.getId()))
                .andExpect(jsonPath("$.data.hasMore").value(false));
    }

    @Test
    void focusedThreadIncludesSelectionAndPagesBothWaysWithoutCrossingThreads() throws Exception {
        String peer = "focus@example.test";
        String root = "<root-focus@example.test>";
        var ids = new ArrayList<Long>();
        ids.add(receiveMail(peer, root, null, null, null).getId());
        for (int i = 1; i < 14; i++) {
            ids.add(receiveMail(peer, "<focus-" + i + "@example.test>", null, root, null).getId());
        }
        String base = "/api/admin/mail/received/";
        String path = base + ids.get(7) + "/thread?focus=true";
        JsonNode middle = focusedPage(path, ids.subList(6, 12));
        long before = middle.required("olderCursor").asLong();
        long after = middle.required("newerCursor").asLong();
        assertThat(before).isPositive();
        assertThat(after).isGreaterThan(before);
        var oldest = focusedPage(path + "&before=" + before, ids.subList(0, 6));
        assertThat(oldest.hasNonNull("olderCursor")).isFalse();
        assertThat(oldest.get("hasMore").asBoolean()).isFalse();
        var newest = focusedPage(path + "&after=" + after, ids.subList(12, 14));
        assertThat(newest.hasNonNull("newerCursor")).isFalse();
        focusedPage(base + ids.getFirst() + "/thread?focus=true", ids.subList(0, 6));
        focusedPage(base + ids.getLast() + "/thread?focus=true", ids.subList(8, 14));

        var other = receiveMail(peer, "<unrelated-focus@example.test>", null, null, null);
        mvc.perform(get(base + other.getId() + "/thread?focus=true&before=" + before).with(actor(Role.ADMIN)))
                .andExpect(status().isNotFound());
        for (var arg : List.of("&before=0", "&page=1", "&before=" + before + "&after=" + after)) {
            mvc.perform(get(path + arg).with(actor(Role.ADMIN))).andExpect(status().isBadRequest());
        }
        mvc.perform(get(path + "&after=" + after).with(actor(Role.USER))).andExpect(status().isForbidden());
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
    }

    private JsonNode focusedPage(String path, List<Long> expected) throws Exception {
        var result = mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode data = mapper.readTree(result).required("data");
        var actual = new ArrayList<Long>();
        data.required("messages").forEach(item -> actual.add(item.required("id").asLong()));
        assertThat(actual).containsExactlyElementsOf(expected);
        return data;
    }

    @Test
    void legacyOriginalIsAnExplicitReadWithEnvelopeAndVisibilityChecks() throws Exception {
        String sender = "legacy-inbox@example.test";
        UUID id = UUID.randomUUID();
        String messageId = "<legacy-message@example.test>";
        Inquiry old = Inquiry.builder().resendEmailId(id.toString()).inboundMessageId(messageId)
                .title("기존 문의").content("기존 본문").guestEmail(sender).category(Inquiry.InquiryCategory.ETC).build();
        inquiries.saveAndFlush(old);
        old.answer(RESPONSE);
        inquiries.saveAndFlush(old);
        String path = "/api/admin/mail/received/" + old.getId();
        mvc.perform(get(path + "/thread").with(actor(Role.ADMIN)))
                .andExpect(jsonPath("$.data.messages.length()").value(2))
                .andExpect(jsonPath("$.data.messages[0].originalAvailable").value(true))
                .andExpect(jsonPath("$.data.messages[0].messageId").value(messageId))
                .andExpect(jsonPath("$.data.messages[0].rawAvailable").value(true))
                .andExpect(jsonPath("$.data.messages[1].reconstructedHtml").value(true))
                .andExpect(jsonPath("$.data.messages[1].rawAvailable").value(false))
                .andExpect(jsonPath("$.data.messages[1].text").value(RESPONSE));
        mvc.perform(get(path + "/original").with(actor(Role.USER))).andExpect(status().isForbidden());
        verifyNoInteractions(client);
        var original = mapper.createObjectNode().put("id", id.toString()).put("message_id", messageId)
                .put("from", sender).put("html", "<p>복구한 원문</p>");
        original.putArray("to").add(SUPPORT);
        when(client.retrieveOriginal(id)).thenReturn(Optional.of(original.deepCopy().put("from", "other@example.test")),
                Optional.of(original));
        mvc.perform(get(path + "/original").with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(path + "/original").with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.html").value("<p>복구한 원문</p>"));
        receiveMail(sender, "<new-reply@example.test>", null, messageId, null);
        mvc.perform(get(path + "/thread").with(actor(Role.ADMIN)))
                .andExpect(jsonPath("$.data.messages.length()").value(3))
                .andExpect(jsonPath("$.data.messages[0].html").doesNotExist())
                .andExpect(jsonPath("$.data.messages[1].text").value(RESPONSE));
        old.setDeletedAt(java.time.LocalDateTime.now());
        inquiries.saveAndFlush(old);
        mvc.perform(get(path + "/original").with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(path + "/thread").with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        verify(client, times(2)).retrieveOriginal(id);
        old.setDeletedAt(null);
        inquiries.saveAndFlush(old);
        verifyNoInteractions(mailSender);
    }

    @Test
    void oversizedBodyStillSavesThePhotoFromTheSignedWebhook() throws Exception {
        UUID id = UUID.randomUUID();
        var event = mapper.readTree(envelope(id, SUPPORT, "large-body@example.test"));
        var attachments = event.withObject("/data").putArray("attachments");
        attachments.addObject().put("id", UUID.randomUUID().toString()).put("filename", "photo.png")
                .put("content_type", "image/png").put("content_id", "inline");
        byte[] png = photoBytes();
        when(client.retrieve(id)).thenReturn(Optional.empty());
        when(client.retrieveAttachments(id, attachments)).thenReturn(List.of(
                new MailAttachment("photo.png", "image/png", "inline", png)));
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, mapper.writeValueAsBytes(event))).andExpect(status().isOk());
        Inquiry received = inquiry(id);
        assertThat(received.getContent()).contains("메일이 커서");
        var photoId = photos.findInquiryPhotoIds(received.getId()).getFirst();
        mvc.perform(get("/api/admin/mail/received/{id}/attachments/{photo}", received.getId(), photoId)
                .with(actor(Role.ADMIN))).andExpect(status().isOk()).andExpect(content().bytes(png));
        verify(client).retrieveAttachments(id, attachments);
    }

    @Test
    void missingInlineIdCanBeRecoveredWhenHtmlAndThePhotoWereAlreadySaved() throws Exception {
        String peer = "inline-recovery@example.test";
        String messageId = "<inline-recovery@example.test>";
        String html = "<img src=\"cid:logo@example.test\">";
        Inquiry received = receiveMail(peer, messageId, html, null, null);
        UUID emailId = UUID.fromString(received.getResendEmailId());
        byte[] png = photoBytes();
        var stored = photos.saveAndFlush(new SupportMailPhoto(received.getId(), null, "logo.png", "image/png", png));
        String path = "/api/admin/mail/received/" + received.getId();
        mvc.perform(get(path + "/thread").with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages[0].html").value(html))
                .andExpect(jsonPath("$.data.messages[0].originalAvailable").value(true))
                .andExpect(jsonPath("$.data.messages[0].attachments[0].contentId").doesNotExist());
        verify(client, never()).retrieveOriginal(any());

        var source = mapper.createObjectNode().put("id", emailId.toString()).put("from", peer).put("message_id", messageId);
        source.putArray("to").add(SUPPORT);
        source.putArray("attachments").addObject().put("id", UUID.randomUUID().toString()).put("filename", "logo.png")
                .put("content_type", "image/png").put("size", png.length).put("content_id", "<logo@example.test>");
        when(client.retrieveOriginal(emailId)).thenReturn(Optional.of(source));
        mvc.perform(get(path + "/original").with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.storedContentIds['" + stored.getId() + "']").value("logo@example.test"))
                .andExpect(jsonPath("$.data.attachments").isEmpty());
        verify(client, never()).retrieveAttachment(any(), any());
        assertThat(photos.findById(stored.getId()).orElseThrow().getContentId()).isNull();
    }

    @Test
    void legacySentMailAndWebsiteInquiriesNeverClaimToHaveMime() throws Exception {
        var sent = sentMail.saveAndFlush(AdminSentMail.builder().subject("이전 발송").body("본문").toEmail(SENDER).build());
        mvc.perform(get("/api/admin/mail/sent/{id}/thread", sent.getId()).with(actor(Role.ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages[0].originalAvailable").value(false))
                .andExpect(jsonPath("$.data.messages[0].reconstructedHtml").value(true))
                .andExpect(jsonPath("$.data.messages[0].rawAvailable").value(false))
                .andExpect(jsonPath("$.data.messages[0].messageId").doesNotExist());
        var inquiry = inquiries.saveAndFlush(Inquiry.builder().guestEmail(SENDER).title("웹 문의").content("본문")
                .category(Inquiry.InquiryCategory.ETC).build());
        String path = "/api/admin/mail/received/" + inquiry.getId();
        mvc.perform(get(path + "/thread").with(actor(Role.ADMIN)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.messages[0].rawAvailable").value(false))
                .andExpect(jsonPath("$.data.messages[0].originalAvailable").value(false));
        mvc.perform(get(path + "/raw").with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        verifyNoInteractions(client, mailSender);
    }

    @Test
    void rawRequiresAdminRateLimitVerifiedIdentityAndVisibilityEvenAfterDownload() throws Exception {
        var id = UUID.randomUUID();
        var inquiry = inquiries.saveAndFlush(Inquiry.builder().resendEmailId(id.toString()).inboundMessageId(MESSAGE_ID)
                .guestEmail(SENDER).title("수신 원문").content("일반 본문").category(Inquiry.InquiryCategory.ETC).build());
        String path = "/api/admin/mail/received/" + inquiry.getId() + "/raw";
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).with(actor(Role.USER))).andExpect(status().isForbidden());
        when(limiter.tryConsume("resend", RateLimiter.Policy.RESEND_MAIL_RETRIEVE)).thenReturn(false, true);
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isServiceUnavailable());
        verifyNoInteractions(client);

        var source = mapper.createObjectNode().put("id", id.toString()).put("message_id", MESSAGE_ID).put("from", SENDER);
        source.putArray("to").add(SUPPORT);
        var metadata = source.putObject("raw").put("download_url", "https://cdn.resend.app/receiving/raw/" + id + "?Signature=synthetic");
        when(client.retrieveOriginal(id)).thenReturn(Optional.of(source.deepCopy().put("message_id", "<other@example.test>")),
                Optional.of(source));
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        verify(client, never()).retrieveRaw(any(), any(), any());

        String raw = "From: " + SENDER + "\r\nMessage-ID: " + MESSAGE_ID + "\r\n\r\n합성 원문\r\n";
        when(client.retrieveRaw(id, metadata, MESSAGE_ID)).thenReturn(Optional.empty(), Optional.of(raw))
                .thenAnswer(call -> {
                    inquiry.setDeletedAt(java.time.LocalDateTime.now());
                    inquiries.saveAndFlush(inquiry);
                    return Optional.of(raw);
                });
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.raw").value(raw))
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("Signature="))));
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        verify(client, times(3)).retrieveRaw(id, metadata, MESSAGE_ID);
        verify(client, times(4)).retrieveOriginal(id);
        verifyNoInteractions(mailSender);
    }

    private Inquiry receiveMail(String sender, String messageId, String html, String parent, String references) throws Exception {
        UUID id = UUID.randomUUID();
        var message = mapper.createObjectNode().put("text", "일반 본문").put("html", html);
        var headers = message.putObject("headers");
        if (parent != null) headers.put("iN-rePLy-to", parent);
        if (references != null) headers.put("References", references);
        when(client.retrieve(id)).thenReturn(Optional.of(message));
        String raw = new String(envelope(id, SUPPORT, sender), StandardCharsets.UTF_8).replace(MESSAGE_ID, messageId);
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, raw.getBytes(StandardCharsets.UTF_8))).andExpect(status().isOk());
        return inquiry(id);
    }

    @Test
    void inquiryPreviewRendersTheDeliveryTemplateWithoutWritingOrSending() throws Exception {
        when(emailService.buildInquiryAlertContent(anyString(), anyString(), anyString(), anyString(), anyString())).thenCallRealMethod();
        long inquiryCount = inquiries.count();
        long photoCount = photos.count();
        String request = mapper.writeValueAsString(Map.of("category", "ETC", "title", "합성 <script> 제목",
                "content", "첫 줄\n둘째 줄", "guestName", "합성", "guestEmail", SENDER));
        for (String path : List.of("/api/inquiries/preview", "/api/v1/inquiries/preview")) {
            String result = mvc.perform(post(path).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(request))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            String html = mapper.readTree(result).at("/data/html").asText();
            assertThat(html).isEqualTo(new EmailService(mailSender).buildInquiryAlertContent(
                    "합성 (비회원)", SENDER, "기타 문의", "합성 <script> 제목", "첫 줄\n둘째 줄"));
            assertThat(html).contains("RESERVE", "새 문의", "관리자 패널", "&lt;script&gt;", "첫 줄<br>둘째 줄");
        }
        assertThat(inquiries.count()).isEqualTo(inquiryCount);
        assertThat(photos.count()).isEqualTo(photoCount);
        verifyNoInteractions(mailSender, client);
        verify(limiter, never()).tryConsume(anyString(), eq(RateLimiter.Policy.INQUIRY_CREATE));
    }

    @Test
    void mailPreviewKeepsAdminAuthorizationAndDoesNotSendOrSave() throws Exception {
        String request = mapper.writeValueAsString(Map.of("toEmail", SENDER, "subject", "합성 제목", "body", "합성 <b>본문</b>"));
        long before = sentMail.count();
        mvc.perform(post("/api/admin/mail/preview").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/admin/mail/preview").with(actor(Role.USER)).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(request)).andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/mail/preview").with(actor(Role.ADMIN)).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(request)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.html").value(org.hamcrest.Matchers.containsString("합성 &lt;b&gt;본문&lt;/b&gt;")))
                .andExpect(jsonPath("$.data.html").value(org.hamcrest.Matchers.containsString(
                        "© " + ServiceTime.today().getYear() + " RESERVE")));
        assertThat(sentMail.count()).isEqualTo(before);
        verifyNoInteractions(mailSender, client);
        verify(resourceLimits, never()).adminMail(anyLong());
    }

    @Test
    void previewLimitAndInvalidInputStopBeforeRendering() throws Exception {
        String request = mapper.writeValueAsString(Map.of("category", "ETC", "title", "합성", "content", "문의",
                "guestName", "합성", "guestEmail", SENDER));
        when(limiter.tryConsume(anyString(), eq(RateLimiter.Policy.MAIL_PREVIEW))).thenReturn(false);
        mvc.perform(post("/api/inquiries/preview").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isTooManyRequests());
        when(limiter.tryConsume(anyString(), eq(RateLimiter.Policy.MAIL_PREVIEW))).thenReturn(true);
        mvc.perform(post("/api/inquiries/preview").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(request.replace("ETC", "INVALID"))).andExpect(status().isBadRequest());
        verifyNoInteractions(emailService, mailSender, client);
    }

    @Test
    void rejectsTamperingAndStaleSignaturesAndIgnoresMailForOtherAddresses() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] body = envelope(id, SUPPORT, SENDER);
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, body).content(envelope(id, SUPPORT, "other@example.test")))
                .andExpect(status().isUnauthorized());
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, body, Instant.now().minusSeconds(301).getEpochSecond()))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(ApiPaths.RESEND_INBOUND).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(ApiPaths.RESEND_INBOUND).contentType(MediaType.APPLICATION_JSON).content(new byte[256 * 1024 + 1]))
                .andExpect(status().isPayloadTooLarge());
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, envelope(id, "elsewhere@example.test", SENDER)))
                .andExpect(status().isOk());
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, envelope(id, SUPPORT, "system@example.test")))
                .andExpect(status().isOk());
        assertThat(inquiries.existsByResendEmailId(id.toString())).isFalse();
        verifyNoInteractions(client, mailSender);
    }

    @Test
    void retriesTemporaryFailureAndStoresHtmlMailAsText() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] body = envelope(id, SUPPORT, "html@example.test");
        when(client.retrieve(id))
                .thenThrow(new InquiryException("Synthetic provider failure", HttpStatus.SERVICE_UNAVAILABLE))
                .thenReturn(Optional.of(mapper.createObjectNode().put("html",
                        "<html><head><title>hidden title</title></head><body><p>예약 &amp; 일정</p>"
                                + "<script>hidden script</script><img src='https://example.test/pixel'><p>확인</p></body></html>")));
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, body)).andExpect(status().isServiceUnavailable());
        assertThat(inquiries.existsByResendEmailId(id.toString())).isFalse();
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, body)).andExpect(status().isOk());
        assertThat(inquiry(id).getContent()).contains("예약 & 일정", "확인").doesNotContain("<", "hidden", "example.test");
        verifyNoInteractions(mailSender);
    }

    @Test
    void parallelRedeliveriesStoreOnlyOneInquiry() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] body = envelope(id, SUPPORT, "duplicate@example.test");
        var bothFetching = new CountDownLatch(2);
        when(client.retrieve(id)).thenAnswer(call -> {
            bothFetching.countDown();
            assertThat(bothFetching.await(5, TimeUnit.SECONDS)).isTrue();
            return Optional.of(mapper.createObjectNode().put("text", "동시 수신 확인"));
        });

        try (var threads = Executors.newFixedThreadPool(2)) {
            var first = threads.submit(() -> mvc.perform(signed(ApiPaths.RESEND_INBOUND, body)).andExpect(status().isOk()));
            var second = threads.submit(() -> mvc.perform(signed(ApiPaths.RESEND_INBOUND, body)).andExpect(status().isOk()));
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }
        assertThat(inquiries.findAll().stream().filter(inquiry -> id.toString().equals(inquiry.getResendEmailId()))).hasSize(1);
    }

    @Test
    void outboundLimitPreservesPendingStatusWithoutSendingMail() throws Exception {
        UUID id = UUID.randomUUID();
        when(client.retrieve(id)).thenReturn(Optional.of(mapper.createObjectNode().put("text", "발송 한도 확인")));
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, envelope(id, SUPPORT, "limit@example.test"))).andExpect(status().isOk());
        doThrow(ResourceLimitException.exceeded("메일 발송", 45_000)).when(resourceLimits).adminMail(91);
        mvc.perform(reply(inquiry(id).getId(), Role.ADMIN)).andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "45"));
        mvc.perform(post("/api/admin/mail/compose").with(actor(Role.ADMIN)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"toEmail":"reply@example.test","subject":"합성 발송","body":"발송 한도 확인","marketing":false}
                                """))
                .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "45"));
        assertThat(inquiry(id).getStatus()).isEqualTo(Inquiry.InquiryStatus.PENDING);
        verifyNoInteractions(mailSender);
    }

    @Test
    void localHttpReceivesRepliesTrashesAndRestoresASyntheticInquiry() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] body = envelope(id, SUPPORT, "local-http@example.test");
        byte[] photo = photoBytes();
        var receivedMail = mapper.createObjectNode().put("text", "로컬 수신 확인");
        var attachments = receivedMail.putArray("attachments");
        attachments.addObject().put("id", UUID.randomUUID().toString());
        when(client.retrieve(id)).thenReturn(Optional.of(receivedMail));
        when(client.retrieveAttachments(id, attachments)).thenReturn(List.of(new MailAttachment("photo.png", "image/png", null, photo)));
        var mail = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(mail);
        Member admin = members.saveAndFlush(Member.builder().email("mailbox-admin-" + id + "@example.test")
                .name("합성 관리자").role(Role.ADMIN).provider(AuthProvider.LOCAL).termsAgreed(true).build());
        String token = tokens.issueVerifiedSession(admin, null, "PASSWORD_MFA").accessToken();

        try (var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()) {
            assertThat(sendWebhook(http, body).statusCode()).isEqualTo(200);
            Inquiry received = inquiry(id);
            String detail = "/api/inquiries/admin/" + received.getId();
            String photoPath = detail + "/photos/" + photos.findInquiryPhotoIds(received.getId()).getFirst();
            var inbox = send(http, local(ADMIN_LIST + "?search=local-http", token).GET());
            assertThat(inbox.statusCode()).isEqualTo(200);
            assertThat(mapper.readTree(inbox.body()).at("/data/content/0/inboundEmail").asBoolean()).isTrue();
            var downloaded = http.send(local(photoPath, token).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            assertThat(downloaded.statusCode()).isEqualTo(200);
            assertThat(downloaded.body()).isEqualTo(photo);

            var reply = send(http, local(detail + "/reply", token)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString("{\"answer\":\"확인했어요.\"}")));
            assertThat(reply.statusCode()).isEqualTo(200);
            assertThat(mapper.readTree(reply.body()).at("/data/status").asText()).isEqualTo("ANSWERED");
            verify(mailSender).send(mail);
            assertThat(mail.getHeader("In-Reply-To", null)).isEqualTo(MESSAGE_ID);

            assertThat(send(http, local(detail, token).DELETE()).statusCode()).isEqualTo(200);
            assertThat(send(http, local(detail, token).DELETE()).statusCode()).isEqualTo(200);
            assertThat(send(http, local(detail, token).GET()).statusCode()).isEqualTo(404);
            assertThat(send(http, local(photoPath, token).GET()).statusCode()).isEqualTo(404);
            var trash = send(http, local("/api/admin/trash?type=RECEIVED_INQUIRY", token).GET());
            assertThat(trash.statusCode()).isEqualTo(200);
            var trashed = mapper.readTree(trash.body()).at("/data/content");
            assertThat(trashed.size()).isEqualTo(1);
            assertThat(trashed.get(0).path("entityId").asLong()).isEqualTo(received.getId());

            assertThat(sendWebhook(http, body).statusCode()).isEqualTo(200);
            verify(client).retrieve(id);
            assertThat(send(http, local(detail, token).GET()).statusCode()).isEqualTo(404);
            String restore = "/api/admin/trash/RECEIVED_INQUIRY/" + received.getId() + "/restore";
            assertThat(send(http, local(restore, token).POST(HttpRequest.BodyPublishers.noBody())).statusCode()).isEqualTo(200);
            var restored = send(http, local(detail, token).GET());
            assertThat(restored.statusCode()).isEqualTo(200);
            assertThat(mapper.readTree(restored.body()).at("/data/status").asText()).isEqualTo("ANSWERED");
            assertThat(send(http, local(photoPath, token).GET()).statusCode()).isEqualTo(200);
            assertThat(send(http, local(restore, token).POST(HttpRequest.BodyPublishers.noBody())).statusCode()).isEqualTo(404);
        }
    }

    @Test
    void localHttpKeepsMixedAttachmentsAndHtmlAcrossComposeReceiveAndReply() throws Exception {
        var id = UUID.randomUUID();
        String peer = "mixed-mail@example.test";
        var admin = members.saveAndFlush(Member.builder().email("mixed-admin-" + id + "@example.test")
                .name("합성 관리자").role(Role.ADMIN).provider(AuthProvider.LOCAL).termsAgreed(true).build());
        String token = tokens.issueVerifiedSession(admin, null, "PASSWORD_MFA").accessToken();
        var first = new MimeMessage(Session.getInstance(new Properties()));
        var answer = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(first, answer);
        var originalFiles = List.of(new MailAttachment("original.png", "image/png", null, photoBytes(0x1570EF)),
                new MailAttachment("notice.txt", "text/plain", null, "일정 안내".getBytes(StandardCharsets.UTF_8)));
        var receivedFiles = List.of(new MailAttachment("inline.png", "image/png", "<inline@example.test>", photoBytes(0x109C55)),
                new MailAttachment("ticket.pdf", "application/pdf", null, pdfBytes()));
        var replyFiles = List.of(new MailAttachment("answer.png", "image/png", null, photoBytes(0xF47020)),
                new MailAttachment("answer.txt", "text/plain", null, "예약 확인".getBytes(StandardCharsets.UTF_8)));

        try (var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()) {
            sendDraft(http, token, "/api/v1/admin/mail/compose", Map.of("toEmail", peer, "subject", "합성 문의",
                    "body", "첫 안내\n사진을 확인해주세요.", "marketing", false), originalFiles);
            String parent = first.getHeader("Message-ID", null);
            assertThat(parent).isNotBlank();
            String html = "<style>p{color:#345}</style><p>회신 사진</p><img src=\"cid:inline@example.test\">";
            var message = mapper.createObjectNode().put("text", "회신 사진").put("html", html);
            message.putObject("headers").put("In-Reply-To", parent).put("References", parent);
            var metadata = message.putArray("attachments");
            for (var file : receivedFiles) metadata.addObject().put("id", UUID.randomUUID().toString())
                    .put("filename", file.filename()).put("content_type", file.contentType())
                    .put("content_id", file.contentId()).put("size", file.bytes().length);
            when(client.retrieve(id)).thenReturn(Optional.of(message));
            when(client.retrieveAttachments(id, metadata)).thenReturn(receivedFiles);
            byte[] event = envelope(id, SUPPORT, peer);
            assertThat(sendWebhook(http, event).statusCode()).isEqualTo(200);
            assertThat(sendWebhook(http, event).statusCode()).isEqualTo(200);
            verify(client).retrieveAttachments(id, metadata);

            JsonNode inbox = localData(http, token, ADMIN_LIST + "?summary=true&search=mixed-mail").path("content");
            assertThat(inbox.size()).isOne();
            assertThat(inbox.at("/0/contentPreview").asText()).isEqualTo("회신 사진");
            assertThat(inbox.get(0).has("attachments")).isFalse();
            long receivedId = inbox.at("/0/id").asLong();
            sendDraft(http, token, "/api/v1/inquiries/admin/" + receivedId + "/reply",
                    Map.of("answer", "확인 <완료>"), replyFiles);
            verify(mailSender).send(first);
            verify(mailSender).send(answer);
            assertThat(answer.getHeader("In-Reply-To", null)).isEqualTo(MESSAGE_ID);
            assertThat(answer.getAllRecipients()).extracting(Object::toString).containsExactly(peer);

            String base = "/api/v1/admin/mail/";
            JsonNode thread = localData(http, token, base + "received/" + receivedId + "/thread").path("messages");
            assertThat(thread.size()).isEqualTo(3);
            assertThat(thread.at("/0/html").asText()).contains("첫 안내<br>사진을 확인해주세요.");
            assertThat(thread.at("/1/html").asText()).isEqualTo(html);
            assertThat(thread.at("/1/status").asText()).isEqualTo("ANSWERED");
            assertThat(thread.at("/1/attachments/0/contentId").asText()).isEqualTo("inline@example.test");
            assertThat(thread.at("/2/html").asText()).contains("확인 &lt;완료&gt;");
            JsonNode sent = localData(http, token, base + "sent?summary=true&search=mixed-mail").path("content");
            assertThat(sent.size()).isEqualTo(2);
            assertThat(sent.at("/0/id")).isEqualTo(thread.at("/2/id"));
            assertThat(sent.at("/1/id")).isEqualTo(thread.at("/0/id"));
            String sentPath = base + "sent/" + sent.at("/0/id").asLong();
            assertThat(localData(http, token, sentPath + "/thread").path("messages")).isEqualTo(thread);
            assertMime(first, thread.get(0), originalFiles);
            assertMime(answer, thread.get(2), replyFiles);
            assertAttachments(http, token, thread.get(0), originalFiles);
            assertAttachments(http, token, thread.get(1), receivedFiles);
            assertAttachments(http, token, thread.get(2), replyFiles);
            long incomingFile = thread.at("/1/attachments/0/id").asLong();
            assertThat(send(http, local(sentPath + "/attachments/" + incomingFile, token).GET()).statusCode()).isEqualTo(404);
            verify(client, never()).retrieveOriginal(any());
        }
    }

    private JsonNode localData(HttpClient http, String token, String path) throws Exception {
        var response = send(http, local(path, token).GET());
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        return mapper.readTree(response.body()).path("data");
    }

    private void sendDraft(HttpClient http, String token, String path, Map<String, ?> draft,
                           List<MailAttachment> attachments) throws Exception {
        var parts = new LinkedMultiValueMap<String, Object>();
        var json = new HttpHeaders();
        json.setContentType(MediaType.APPLICATION_JSON);
        json.setContentDispositionFormData("request", "blob");
        parts.add("request", new HttpEntity<>(mapper.writeValueAsBytes(draft), json));
        for (var file : attachments) {
            var headers = new HttpHeaders();
            headers.setContentType(MediaType.parseMediaType(file.contentType()));
            headers.setContentDispositionFormData("photos", file.filename());
            parts.add("photos", new HttpEntity<>(file.bytes(), headers));
        }
        var output = new MockHttpOutputMessage();
        new FormHttpMessageConverter().write(parts, MediaType.MULTIPART_FORM_DATA, output);
        var response = send(http, local(path, token).header("Content-Type", output.getHeaders().getContentType().toString())
                .header("Idempotency-Key", UUID.randomUUID().toString())
                .POST(HttpRequest.BodyPublishers.ofByteArray(output.getBodyAsBytes())));
        assertThat(response.statusCode()).as(path).isEqualTo(200);
    }

    private static void assertMime(MimeMessage message, JsonNode stored, List<MailAttachment> files) throws Exception {
        assertThat(message.getHeader("Message-ID", null)).isEqualTo(stored.path("messageId").asText());
        message.saveChanges();
        var mixed = (Multipart) message.getContent();
        assertThat(mixed.getCount()).isEqualTo(files.size() + 1);
        var related = (Multipart) mixed.getBodyPart(0).getContent();
        assertThat(related.getBodyPart(0).getContent()).isEqualTo(stored.path("html").asText());
        for (int i = 0; i < files.size(); i++) {
            var part = mixed.getBodyPart(i + 1);
            assertThat(part.getFileName()).isEqualTo(files.get(i).filename());
            try (var stream = part.getInputStream()) {
                assertThat(stream.readAllBytes()).isEqualTo(files.get(i).bytes());
            }
        }
    }

    private void assertAttachments(HttpClient http, String token, JsonNode message, List<MailAttachment> files) throws Exception {
        boolean received = message.path("received").asBoolean();
        long id = message.path("id").asLong();
        String path = "/api/v1/admin/mail/" + (received ? "received/" : "sent/") + id;
        var attachments = localData(http, token, path + "/attachments");
        assertThat(attachments).isEqualTo(message.path("attachments"));
        assertThat(attachments.size()).isEqualTo(files.size());
        var photoIds = localData(http, token, (received ? "/api/inquiries/admin/" + id : path) + "/photos");
        assertThat(photoIds.size()).isOne();
        assertThat(photoIds.get(0)).isEqualTo(attachments.at("/0/id"));
        for (int i = 0; i < files.size(); i++) {
            var expected = files.get(i);
            var info = attachments.get(i);
            assertThat(info.path("filename").asText()).isEqualTo(expected.filename());
            assertThat(info.path("size").asLong()).isEqualTo(expected.bytes().length);
            String file = path + "/attachments/" + info.path("id").asLong();
            for (boolean preview : List.of(true, false)) {
                var request = local(file + (preview ? "?preview=true" : ""), token).GET();
                var response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
                assertThat(response.statusCode()).as(file).isEqualTo(200);
                assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
                assertThat(response.headers().firstValue("Content-Type").orElseThrow())
                        .startsWith(preview ? expected.contentType() : "application/octet-stream");
                assertThat(response.headers().firstValue("Content-Disposition").orElseThrow())
                        .startsWith(preview ? "inline" : "attachment");
                assertThat(response.body()).isEqualTo(expected.bytes());
            }
        }
    }

    @Test
    void mailDocumentsFollowTheMessageVisibilityAndDoNotAppearAsPhotos() throws Exception {
        String sender = "documents@example.test";
        UUID emailId = UUID.randomUUID();
        byte[] pdf = "%PDF-1.7\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        var mail = mapper.createObjectNode().put("text", "첨부 문서").put("html", "<p>첨부 문서</p>");
        var attachments = mail.putArray("attachments");
        attachments.addObject().put("id", UUID.randomUUID().toString());
        var document = new MailAttachment("details.pdf", "application/pdf", null, pdf);
        when(client.retrieve(emailId)).thenReturn(Optional.of(mail));
        when(client.retrieveAttachments(emailId, attachments)).thenReturn(List.of(document));
        mvc.perform(signed(ApiPaths.RESEND_INBOUND, envelope(emailId, SUPPORT, sender))).andExpect(status().isOk());
        Inquiry received = inquiry(emailId);
        String path = "/api/admin/mail/received/" + received.getId();
        String list = path + "/attachments";
        mvc.perform(get(list)).andExpect(status().isUnauthorized());
        mvc.perform(get(list).with(actor(Role.USER))).andExpect(status().isForbidden());
        var result = mvc.perform(get(list).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data[0].filename").value("details.pdf"))
                .andExpect(jsonPath("$.data[0].size").value(pdf.length))
                .andExpect(jsonPath("$.data[0].contentType").value("application/pdf"))
                .andExpect(jsonPath("$.data[0].bytes").doesNotExist()).andReturn();
        long fileId = mapper.readTree(result.getResponse().getContentAsString()).at("/data/0/id").asLong();
        String file = list + "/" + fileId;
        assertThat(photos.findInquiryPhotoIds(received.getId())).isEmpty();
        mvc.perform(get("/api/inquiries/admin/{id}/photos/{photoId}", received.getId(), fileId)
                        .with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(file).with(actor(Role.USER))).andExpect(status().isForbidden());
        mvc.perform(get(file).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.startsWith("attachment")))
                .andExpect(content().contentType(MediaType.APPLICATION_OCTET_STREAM)).andExpect(content().bytes(pdf));
        mvc.perform(get(file).param("preview", "true").with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.startsWith("inline")))
                .andExpect(content().contentType(MediaType.APPLICATION_PDF)).andExpect(content().bytes(pdf));
        mvc.perform(get("/api/admin/mail/sent/{id}/attachments/{fileId}", received.getId(), fileId)
                .with(actor(Role.ADMIN))).andExpect(status().isNotFound());

        var sent = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(sent);
        var answer = jsonPart("{\"answer\":\"확인했어요.\"}");
        byte[] text = "계약 내용".getBytes(StandardCharsets.UTF_8);
        var upload = new MockMultipartFile("photos", "terms.txt", "text/plain", text);
        mvc.perform(multipart("/api/inquiries/admin/{id}/reply", received.getId()).file(answer).file(upload)
                .with(actor(Role.ADMIN)).with(csrf())).andExpect(status().isOk());
        sent.saveChanges();
        var mimeFile = ((Multipart) sent.getContent()).getBodyPart(1);
        assertThat(mimeFile.getFileName()).isEqualTo("terms.txt");
        var thread = mvc.perform(get(path + "/thread").with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages[0].attachments[0].id").value(fileId))
                .andExpect(jsonPath("$.data.messages[1].attachments[0].filename").value("terms.txt")).andReturn();
        var outgoing = mapper.readTree(thread.getResponse().getContentAsString()).at("/data/messages/1");
        long sentId = outgoing.path("id").asLong();
        String sentFile = "/api/admin/mail/sent/" + sentId + "/attachments/" + outgoing.at("/attachments/0/id").asLong();
        mvc.perform(get(sentFile).with(actor(Role.ADMIN))).andExpect(status().isOk()).andExpect(content().bytes(text));
        var parent = sentMail.findById(sentId).orElseThrow();
        parent.softDelete();
        sentMail.saveAndFlush(parent);
        mvc.perform(get(sentFile).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        received.setDeletedAt(java.time.LocalDateTime.now());
        inquiries.saveAndFlush(received);
        mvc.perform(get(list).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        mvc.perform(get(file).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        received.setDeletedAt(null);
        inquiries.saveAndFlush(received);
    }

    @Test
    void originalDocumentIsFetchedOnlyForTheSelectedMessageAndNeverSavedOnRead() throws Exception {
        String sender = "old-documents@example.test";
        UUID emailId = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        Inquiry old = inquiries.saveAndFlush(Inquiry.builder().resendEmailId(emailId.toString())
                .title("기존 첨부").content("본문").guestEmail(sender).category(Inquiry.InquiryCategory.ETC).build());
        String path = "/api/admin/mail/received/" + old.getId() + "/original";
        String list = path + "/attachments/";
        byte[] bytes = "memo".getBytes(StandardCharsets.UTF_8);
        var mail = mapper.createObjectNode().put("id", emailId.toString()).put("from", sender);
        mail.putArray("to").add(SUPPORT);
        mail.putArray("attachments").addObject().put("id", fileId.toString()).put("filename", "memo.txt")
                .put("content_type", "text/plain").put("size", bytes.length)
                .put("download_url", "https://example.invalid/not-returned");
        when(client.retrieveOriginal(emailId)).thenReturn(Optional.of(mail));
        var info = ResendReceivedMailClient.unstoredAttachments(mail.path("attachments"), List.of()).getFirst();
        when(client.retrieveAttachment(emailId, info)).thenReturn(Optional.of(
                new MailAttachment("memo.txt", "text/plain", null, bytes)));
        long before = photos.count();
        mvc.perform(get(list + fileId).with(actor(Role.USER))).andExpect(status().isForbidden());
        verifyNoInteractions(client);
        mvc.perform(get(path).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.attachments[0].original").value(true))
                .andExpect(jsonPath("$.data.attachments[0].id").value(fileId.toString()))
                .andExpect(jsonPath("$.data.attachments[0].download_url").doesNotExist());
        mvc.perform(get(list + UUID.randomUUID()).with(actor(Role.ADMIN))).andExpect(status().isNotFound());
        verify(client, never()).retrieveAttachment(any(), any());
        mvc.perform(get(list + fileId).with(actor(Role.ADMIN))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().bytes(bytes));
        assertThat(photos.count()).isEqualTo(before);
        verify(client).retrieveAttachment(emailId, info);
        verifyNoInteractions(mailSender);
    }

    @Test
    void receivesWebsitePhotosAndSendsTheReplyAsAPrivateMimeAttachment() throws Exception {
        when(org.springframework.test.util.ReflectionTestUtils.<Boolean>invokeMethod(resourceLimits, "enabled")).thenReturn(true);
        byte[] image = photoBytes();
        var upload = new MockMultipartFile("photos", "inquiry.png", "image/png", image);
        var request = jsonPart("""
                {"category":"ETC","title":"합성 사진 문의","content":"사진을 확인해주세요.",
                 "guestName":"합성 문의자","guestEmail":"photo-inquiry@example.test"}
                """);
        var created = mvc.perform(multipart("/api/inquiries").file(request).file(upload).with(csrf()))
                .andExpect(status().isOk()).andReturn();
        long inquiryId = mapper.readTree(created.getResponse().getContentAsString()).at("/data/id").asLong();
        long photoId = photos.findInquiryPhotoIds(inquiryId).getFirst();
        String path = "/api/inquiries/admin/" + inquiryId + "/photos/" + photoId;
        mvc.perform(get(path).with(actor(Role.USER))).andExpect(status().isForbidden());
        mvc.perform(get(path).with(actor(Role.ADMIN)))
                .andExpect(status().isOk()).andExpect(content().contentType(MediaType.IMAGE_PNG))
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().bytes(image));

        var mail = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenThrow(new MailSendException("Synthetic MIME preparation failure")).thenReturn(mail);
        long before = sentMail.count();
        long beforePhotos = photos.count();
        var answer = jsonPart("{\"answer\":\"확인했어요.\"}");
        mvc.perform(multipart("/api/inquiries/admin/{id}/reply", inquiryId).file(answer).file(upload)
                .with(actor(Role.ADMIN)).with(csrf())).andExpect(status().isInternalServerError());
        assertThat(sentMail.count()).isEqualTo(before);
        assertThat(photos.count()).isEqualTo(beforePhotos);
        assertThat(inquiries.findById(inquiryId).orElseThrow().getStatus()).isEqualTo(Inquiry.InquiryStatus.PENDING);

        mvc.perform(multipart("/api/inquiries/admin/{id}/reply", inquiryId).file(answer).file(upload)
                .with(actor(Role.ADMIN)).with(csrf())).andExpect(status().isOk());
        verify(mailSender).send(mail);
        verify(resourceLimits, times(2)).upload(91, ResourceRateLimiter.Upload.OTHER, 1, image.length);
        mail.saveChanges();
        var attachment = ((Multipart) mail.getContent()).getBodyPart(1);
        assertThat(attachment.getFileName()).isEqualTo("inquiry.png");
        try (var content = attachment.getInputStream()) {
            assertThat(content.readAllBytes()).isEqualTo(image);
        }
        var sent = sentMail.findAll().stream().filter(row -> "photo-inquiry@example.test".equals(row.getToEmail())).findFirst().orElseThrow();
        long sentPhoto = photos.findSentPhotoIds(sent.getId()).getFirst();
        mvc.perform(get("/api/admin/mail/sent/{id}/photos/{photoId}", sent.getId(), photoId).with(actor(Role.ADMIN)))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/admin/mail/sent/{id}/photos/{photoId}", sent.getId(), sentPhoto).with(actor(Role.ADMIN)))
                .andExpect(status().isOk()).andExpect(content().bytes(image));
    }

    @Test
    void doesNotResendAnInquiryReplyWhenSmtpOutcomeIsUncertain() throws Exception {
        var request = jsonPart("""
                {"category":"ETC","title":"합성 회신 문의","content":"회신을 확인해주세요.",
                 "guestName":"합성 문의자","guestEmail":"uncertain-inquiry@example.test"}
                """);
        var created = mvc.perform(multipart("/api/inquiries").file(request).with(csrf()))
                .andExpect(status().isOk()).andReturn();
        long inquiryId = mapper.readTree(created.getResponse().getContentAsString()).at("/data/id").asLong();
        var mail = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(mail);
        doThrow(new MailSendException("Synthetic SMTP acknowledgement loss")).when(mailSender).send(mail);
        var answer = jsonPart("{\"answer\":\"확인했어요.\"}");
        long before = sentMail.count();

        mvc.perform(multipart("/api/inquiries/admin/{id}/reply", inquiryId).file(answer)
                .with(actor(Role.ADMIN)).with(csrf())).andExpect(status().isInternalServerError());
        mvc.perform(multipart("/api/inquiries/admin/{id}/reply", inquiryId).file(answer)
                .with(actor(Role.ADMIN)).with(csrf())).andExpect(status().isConflict());

        verify(mailSender).send(mail);
        assertThat(sentMail.count()).isEqualTo(before);
        assertThat(inquiries.findById(inquiryId).orElseThrow().getStatus()).isEqualTo(Inquiry.InquiryStatus.PENDING);
    }

    private static MockMultipartFile jsonPart(String json) {
        return new MockMultipartFile("request", "request.json", "application/json", json.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] photoBytes() throws Exception {
        return photoBytes(0);
    }

    private static byte[] photoBytes(int rgb) throws Exception {
        var bytes = new ByteArrayOutputStream();
        var image = new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB);
        image.setRGB(0, 0, rgb);
        ImageIO.write(image, "png", bytes);
        return bytes.toByteArray();
    }

    private static byte[] pdfBytes() throws Exception {
        try (var document = new PDDocument(); var bytes = new ByteArrayOutputStream()) {
            document.addPage(new PDPage());
            document.save(bytes);
            return bytes.toByteArray();
        }
    }

    private HttpRequest.Builder local(String path, String token) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(8))
                .header("Cookie", "access_token=" + token).header("Origin", "https://reserve.it.kr");
    }

    private HttpResponse<String> sendWebhook(HttpClient http, byte[] body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + ApiPaths.RESEND_INBOUND))
                .timeout(Duration.ofSeconds(8)).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body));
        signatureHeaders(body, Instant.now().getEpochSecond()).forEach(request::header);
        return send(http, request);
    }

    private static HttpResponse<String> send(HttpClient http, HttpRequest.Builder request) throws Exception {
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private Inquiry inquiry(UUID id) {
        return inquiries.findAll().stream().filter(row -> id.toString().equals(row.getResendEmailId())).findFirst().orElseThrow();
    }

    private byte[] envelope(UUID id, String receivedFor, String sender) throws Exception {
        var event = mapper.createObjectNode().put("type", "email.received");
        var data = event.putObject("data").put("email_id", id.toString()).put("from", sender)
                .put("subject", "합성 문의").put("message_id", MESSAGE_ID);
        data.putArray("received_for").add(receivedFor);
        data.putArray("to").add(SUPPORT);
        return mapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(event);
    }

    private static MockHttpServletRequestBuilder signed(String path, byte[] body) throws Exception {
        return signed(path, body, Instant.now().getEpochSecond());
    }

    private static MockHttpServletRequestBuilder signed(String path, byte[] body, long timestamp) throws Exception {
        var request = post(path).contentType(MediaType.APPLICATION_JSON).content(body);
        signatureHeaders(body, timestamp).forEach(request::header);
        return request;
    }

    private static Map<String, String> signatureHeaders(byte[] body, long timestamp) throws Exception {
        String id = "msg_" + UUID.randomUUID();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(SIGNING_KEY, "HmacSHA256"));
        mac.update((id + "." + timestamp + ".").getBytes(StandardCharsets.US_ASCII));
        String signature = Base64.getEncoder().encodeToString(mac.doFinal(body));
        return Map.of("svix-id", id, "svix-timestamp", Long.toString(timestamp),
                "svix-signature", "v1,unused v1," + signature);
    }

    private static MockHttpServletRequestBuilder reply(Long id, Role role) {
        return post("/api/inquiries/admin/{id}/reply", id).with(actor(role)).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{\"answer\":\"" + RESPONSE + "\"}");
    }

    private static RequestPostProcessor actor(Role role) {
        var member = Member.builder().id(91L).role(role).build();
        return authentication(new UsernamePasswordAuthenticationToken(
                member, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }
}
