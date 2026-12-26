package kr.it.reserve.inquiry;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import kr.it.reserve.inquiry.dto.InquiryDto;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.mailbox.service.MailSearch;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.hibernate.autoconfigure.HibernatePropertiesCustomizer;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Import(InquiryRepositoryGuestVisibilityTest.QueryCapture.class)
class InquiryRepositoryGuestVisibilityTest {

    private static final String RECEIVED = "/inquiries/admin/all";
    private static final String HANDOFFS = "/inquiries/admin/ai-handoffs";
    private static final String SENT = "/admin/mail/sent";
    private static final ThreadLocal<List<String>> SQL = new ThreadLocal<>();

    @TestConfiguration(proxyBeanMethods = false)
    static class QueryCapture {
        @Bean HibernatePropertiesCustomizer captureSummaries() {
            return properties -> properties.put("hibernate.session_factory.statement_inspector", (StatementInspector) sql -> {
                if (SQL.get() != null) SQL.get().add(sql.toLowerCase(Locale.ROOT));
                return sql;
            });
        }
    }

    @Autowired
    private InquiryRepository inquiryRepository;
    @Autowired private MemberRepository members;
    @Autowired private AdminSentMailRepository sentMail;
    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper mapper;
    @MockitoBean private JavaMailSender mailSender;

    @Test
    void onlyAdminsCanRequestBoundedSummaryPagesOnEitherApiVersion() throws Exception {
        for (String prefix : List.of("/api", "/api/v1")) {
            for (String folder : List.of(RECEIVED, HANDOFFS, SENT)) {
                String url = prefix + folder;
                mvc.perform(get(url).param("summary", "true")).andExpect(status().isUnauthorized());
                for (Role role : List.of(Role.USER, Role.BUSINESS)) {
                    mvc.perform(get(url).with(as(role)).param("summary", "true")).andExpect(status().isForbidden());
                }
                mvc.perform(summary(url).param("search", "a".repeat(101))).andExpect(status().isBadRequest());
                mvc.perform(summary(url).param("page", "2147483647")).andExpect(status().isBadRequest());
                mvc.perform(summary(url)).andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(jsonPath("$.data.content").isArray());
            }
        }
        verifyNoInteractions(mailSender);
    }

    @Test
    void summarySelectsOnlyPreviewColumnsAndNeverLoadsMessagesOrAttachments() {
        var page = PageRequest.of(0, 20);
        String pattern = MailSearch.pattern("본문");
        var statements = new ArrayList<String>();
        SQL.set(statements);
        try {
            inquiryRepository.findAdminSummaries(page);
            inquiryRepository.searchAdminSummaries(pattern, page);
            inquiryRepository.findAiHandoffSummaries(pattern, page);
            sentMail.findAdminSummaries(page);
            sentMail.searchAdminSummaries(pattern, page);
        } finally {
            SQL.remove();
        }
        assertThat(statements).hasSize(5).allSatisfy(sql -> {
            String columns = sql.substring(0, sql.indexOf(" from ")).replaceAll("\\s+", "");
            String preview = "substring\\([a-z0-9_]+\\.(content|body),1,81\\)";
            assertThat(columns).containsPattern(preview);
            assertThat(columns.replaceAll(preview, "")).doesNotContainPattern("\\.(content|body|answer|html)\\b");
            assertThat(sql).doesNotContain("attachment", "support_mail_photo");
        });
    }

    @Test
    void separatesExternalFromSiteAndAiBeforePagingCountingAndSearching() throws Exception {
        var member = members.saveAndFlush(Member.builder().name("합성 회원").email("source@example.test").build());
        var guest = inquiryRepository.saveAndFlush(guest("경로점검 비회원").build());
        var site = inquiryRepository.saveAndFlush(guest("경로점검 회원").member(member).build());
        var ai = inquiryRepository.saveAndFlush(guest("경로점검 이관").member(member).aiRequestId(UUID.randomUUID().toString()).build());
        var external = inquiryRepository.saveAndFlush(guest("경로점검 메일").resendEmailId(UUID.randomUUID().toString()).build());
        inquiryRepository.saveAndFlush(guest("경로점검 휴지통").resendEmailId(UUID.randomUUID().toString())
                .deletedAt(LocalDateTime.now()).build());
        for (String pattern : new String[] { null, MailSearch.pattern("경로점검") }) {
            var first = PageRequest.of(0, 1);
            var inbox = inquiryRepository.sourceSummaries(true, pattern, first);
            assertThat(inbox.getTotalElements()).isOne();
            assertThat(inbox.getContent().getFirst().id()).isEqualTo(external.getId());
            var inquiries = inquiryRepository.sourceSummaries(false, pattern, first);
            assertThat(inquiries.getTotalElements()).isEqualTo(3);
            assertThat(inquiryRepository.sourceSummaries(false, pattern, PageRequest.of(3, 1)).getTotalElements()).isEqualTo(3);
            assertThat(inquiryRepository.sourceSummaries(false, pattern, PageRequest.of(0, 10)).getContent())
                    .extracting(row -> row.id()).containsExactlyInAnyOrder(guest.getId(), site.getId(), ai.getId());
        }
        mvc.perform(summary("/api/v1" + RECEIVED).param("source", "EMAIL").param("search", "경로점검"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(external.getId().intValue()));
        mvc.perform(summary("/api" + RECEIVED).param("source", "SITE").param("search", "경로점검"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(3));
        mvc.perform(summary("/api" + RECEIVED).param("source", "UNKNOWN")).andExpect(status().isBadRequest());
    }

    @Test
    void summariesPreserveMemberGuestAndAnswerMetadataWhileFullResponsesStayAvailable() throws Exception {
        String preview = "가".repeat(80);
        String full = preview + " AWS%_! 원문";
        var guest = inquiryRepository.saveAndFlush(guest("웹 문의").content(full).build());
        guest.answer("기존 답변");
        inquiryRepository.saveAndFlush(guest);
        var sent = sentMail.saveAndFlush(sent(full).build());
        var member = members.saveAndFlush(Member.builder().name("이관 회원").email("handoff@example.test").build());
        var handoff = inquiryRepository.saveAndFlush(guest("AI 문의").member(member)
                .aiRequestId(UUID.randomUUID().toString()).content("회원 요청").build());
        var inbound = inquiryRepository.saveAndFlush(guest("수신 제목").resendEmailId(UUID.randomUUID().toString())
                .content("외부 발신").build());
        for (String folder : List.of(RECEIVED, SENT)) {
            mvc.perform(summary("/api/v1" + folder).param("search", " aws%_! "))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0]." + (folder.equals(RECEIVED) ? "contentPreview" : "bodyPreview"))
                            .value(preview + "…"))
                    .andExpect(jsonPath("$.data.content[0].body").doesNotHaveJsonPath())
                    .andExpect(jsonPath("$.data.content[0].content").doesNotHaveJsonPath())
                    .andExpect(jsonPath("$.data.content[0].answer").doesNotHaveJsonPath())
                    .andExpect(jsonPath("$.data.content[0].html").doesNotHaveJsonPath())
                    .andExpect(jsonPath("$.data.content[0].attachments").doesNotHaveJsonPath());
        }
        mvc.perform(summary("/api" + RECEIVED).param("search", "기존 답변"))
                .andExpect(jsonPath("$.data.content[0].id").value(guest.getId()))
                .andExpect(jsonPath("$.data.content[0].memberName").value("문의 손님 (비회원)"))
                .andExpect(jsonPath("$.data.content[0].status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.content[0].statusDisplayName").value("답변 완료"))
                .andExpect(jsonPath("$.data.content[0].categoryDisplayName").value("기타 문의"))
                .andExpect(jsonPath("$.data.content[0].replySubject").value(guest.replySubject()))
                .andExpect(jsonPath("$.data.content[0].createdAt").value(InquiryDto.InquiryResponse.fromEntity(guest).getCreatedAt()))
                .andExpect(jsonPath("$.data.content[0].answeredAt").value(InquiryDto.InquiryResponse.fromEntity(guest).getAnsweredAt()));
        mvc.perform(summary("/api" + RECEIVED).param("search", "외부 발신"))
                .andExpect(jsonPath("$.data.content[0].memberName").value(inbound.getGuestName()))
                .andExpect(jsonPath("$.data.content[0].inboundEmail").value(true))
                .andExpect(jsonPath("$.data.content[0].replySubject").value("Re: 수신 제목"));
        mvc.perform(summary("/api" + HANDOFFS).param("search", "회원 요청"))
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(handoff.getId()))
                .andExpect(jsonPath("$.data.content[0].aiHandoff").value(true))
                .andExpect(jsonPath("$.data.content[0].memberId").value(member.getId()))
                .andExpect(jsonPath("$.data.content[0].memberEmail").value(member.getEmail()))
                .andExpect(jsonPath("$.data.content[0].memberName").value(member.getName()))
                .andExpect(jsonPath("$.data.content[0].contentPreview").value("회원 요청"))
                .andExpect(jsonPath("$.data.content[0].content").doesNotHaveJsonPath());
        mvc.perform(get("/api" + HANDOFFS).with(as(Role.ADMIN)).param("summary", "false"))
                .andExpect(jsonPath("$.data.content[0].content").value("회원 요청"));
        mvc.perform(get("/api" + RECEIVED).with(as(Role.ADMIN)).param("search", "기존 답변"))
                .andExpect(jsonPath("$.data.content[0].content").value(full))
                .andExpect(jsonPath("$.data.content[0].answer").value("기존 답변"));
        mvc.perform(get("/api" + SENT).with(as(Role.ADMIN)).param("search", "AWS%_!"))
                .andExpect(jsonPath("$.data.content[0].body").value(full));
        mvc.perform(get("/api/admin/mail/received/{id}/thread", guest.getId()).with(as(Role.ADMIN)))
                .andExpect(jsonPath("$.data.messages[0].text").value(full))
                .andExpect(jsonPath("$.data.messages[1].text").value("기존 답변"));
        mvc.perform(get("/api/admin/mail/sent/{id}/thread", sent.getId()).with(as(Role.ADMIN)))
                .andExpect(jsonPath("$.data.messages[0].text").value(full))
                .andExpect(jsonPath("$.data.messages[0].reconstructedHtml").value(true));
        verifyNoInteractions(mailSender);
    }

    @Test
    void summaryPageSizeAndOrderAreStableAndTrashStaysHidden() throws Exception {
        var member = members.saveAndFlush(Member.builder().name("이관 회원").email("page@example.test").build());
        var at = LocalDateTime.now();
        for (int i = 0; i <= 21; i++) {
            LocalDateTime deletedAt = i == 21 ? at : null;
            inquiryRepository.save(guest("목록 " + i).member(member).aiRequestId(UUID.randomUUID().toString())
                    .deletedAt(deletedAt).build());
            sentMail.save(sent("내용").subject("목록 " + i).sentAt(at).deletedAt(deletedAt).build());
        }
        inquiryRepository.flush();
        for (String folder : List.of(RECEIVED, HANDOFFS, SENT)) {
            String title = folder.equals(SENT) ? "subject" : "title";
            var response = mvc.perform(summary("/api" + folder).param("size", "100").param("search", "목록 "))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(20))
                    .andExpect(jsonPath("$.data.content[0]." + title).value("목록 20"))
                    .andReturn().getResponse();
            var data = mapper.readTree(response.getContentAsByteArray()).path("data");
            var meta = data.has("page") ? data.get("page") : data;
            assertThat(meta.path("totalElements").asInt()).isEqualTo(21);
            assertThat(meta.path("totalPages").asInt()).isEqualTo(2);
            mvc.perform(summary("/api" + folder).param("page", "1").param("search", "목록"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0]." + title).value("목록 0"));
        }
    }

    @Test
    void countOnlyOlderMatchesOnFullPagesAndAvoidCountsOnLastPages() {
        var member = members.saveAndFlush(Member.builder().name("이관 회원").email("page-slice@example.test").build());
        var time = LocalDateTime.of(2026, 1, 2, 3, 4);
        var sentIds = new ArrayList<Long>();
        var receivedIds = new ArrayList<Long>();
        for (int i = 0; i <= 20; i++) {
            var deleted = i == 20 ? time : null;
            String text = "가".repeat(100) + "문Aws!%_자";
            var inbox = inquiryRepository.save(guest("문의").content(text).member(member)
                    .aiRequestId(UUID.randomUUID().toString()).deletedAt(deleted).build());
            var outbox = sentMail.save(sent(text).sentAt(time).deletedAt(deleted).build());
            if (deleted == null) {
                sentIds.addFirst(outbox.getId());
                receivedIds.addFirst(inbox.getId());
            }
        }
        sentMail.saveAndFlush(sent("문Aws!ZZ자").sentAt(time).build());
        String pattern = MailSearch.pattern("s!%_");
        var statements = new ArrayList<String>();
        SQL.set(statements);
        try {
            var second = PageRequest.of(1, 9);
            var sent = sentMail.searchAdminSummaries(pattern, second);
            var received = inquiryRepository.searchAdminSummaries(pattern, second);
            var handoffs = inquiryRepository.findAiHandoffSummaries(pattern, second);
            assertThat(sent.getTotalElements()).isEqualTo(20);
            assertThat(received.getTotalElements()).isEqualTo(20);
            assertThat(handoffs.getTotalElements()).isEqualTo(20);
            assertThat(sent.getContent()).extracting("id").containsExactlyElementsOf(sentIds.subList(9, 18));
            assertThat(received.getContent()).extracting("id").containsExactlyElementsOf(receivedIds.subList(9, 18));
            assertThat(handoffs.getContent()).isEqualTo(received.getContent());
            assertThat(statements).hasSize(6).filteredOn(sql -> sql.contains("count(")).hasSize(3)
                    .allSatisfy(sql -> assertThat(sql.replaceAll("\\s+", ""))
                            .containsPattern("(created_at|sent_at)<\\?").containsPattern("\\.(inquiry_id|id)<\\?"));

            statements.clear();
            var first = PageRequest.of(0, 20);
            assertThat(sentMail.searchAdminSummaries(pattern, first).getTotalElements()).isEqualTo(20);
            assertThat(inquiryRepository.searchAdminSummaries(MailSearch.pattern("Ws"), first).getTotalElements()).isEqualTo(20);
            assertThat(inquiryRepository.findAiHandoffSummaries(pattern, first).getTotalElements()).isEqualTo(20);
            assertThat(sentMail.searchAdminSummaries(MailSearch.pattern("ZZ"), first).getTotalElements()).isOne();
            assertThat(inquiryRepository.findAiHandoffSummaries(pattern, PageRequest.of(2, 9)).getTotalElements()).isEqualTo(20);
            assertThat(statements).hasSize(5).noneMatch(sql -> sql.contains("count("));

            assertThat(sentMail.searchAdminSummaries(MailSearch.pattern("문"), first).getTotalElements()).isEqualTo(21);
            var beyond = PageRequest.of(3, 9);
            assertThat(sentMail.searchAdminSummaries(pattern, beyond).getTotalElements()).isEqualTo(20);
            assertThat(inquiryRepository.searchAdminSummaries(pattern, beyond).getTotalElements()).isEqualTo(20);
            assertThat(inquiryRepository.findAiHandoffSummaries(pattern, beyond).getTotalElements()).isEqualTo(20);
        } finally {
            SQL.remove();
        }
    }

    @Test
    void openingAnEntryAfterTrashOrDeletionDoesNotExposeDetails() throws Exception {
        var inquiry = inquiryRepository.saveAndFlush(guest("휴지통 문의").deletedAt(LocalDateTime.now()).build());
        var sent = sentMail.saveAndFlush(sent("휴지통 발신").deletedAt(LocalDateTime.now()).build());
        for (String path : List.of("/api/inquiries/admin/" + inquiry.getId(),
                "/api/admin/mail/received/" + inquiry.getId() + "/thread",
                "/api/admin/mail/sent/" + sent.getId() + "/thread",
                "/api/v1/admin/mail/received/" + Long.MAX_VALUE + "/thread",
                "/api/v1/admin/mail/sent/" + Long.MAX_VALUE + "/thread")) {
            mvc.perform(get(path).with(as(Role.ADMIN))).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.data.messages").doesNotExist())
                    .andExpect(jsonPath("$.data.content").doesNotExist());
        }
        verifyNoInteractions(mailSender);
    }

    private static MockHttpServletRequestBuilder summary(String path) {
        return get(path).with(as(Role.ADMIN)).param("summary", "true");
    }

    @Test
    @DisplayName("관리자 문의 목록은 member가 없는 비회원 문의도 반환한다")
    void adminListIncludesGuestInquiry() {
        Inquiry guest = inquiryRepository.saveAndFlush(Inquiry.builder()
                .guestName("비회원")
                .guestEmail("guest@example.test")
                .category(Inquiry.InquiryCategory.ETC)
                .title("비회원 문의")
                .content("관리자 목록에서 사라지면 안 됩니다.")
                .build());

        var page = inquiryRepository.findAllByOrderByCreatedAtDesc(PageRequest.of(0, 20));

        assertThat(page.getContent())
                .extracting(Inquiry::getId)
                .contains(guest.getId());
    }

    @Test
    void adminMailboxSearchIncludesGuestsAndRejectsOtherRoles() throws Exception {
        Inquiry guest = inquiryRepository.saveAndFlush(guest("검색용 문의").build());
        String inbox = "/api/inquiries/admin/all";
        mvc.perform(get(inbox).with(as(Role.USER)).param("search", "검색용")).andExpect(status().isForbidden());
        mvc.perform(get(inbox).with(as(Role.ADMIN)).param("search", "guest-mailbox@example.test"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value(guest.getId()))
                .andExpect(jsonPath("$.data.content[0].status").value("PENDING"));
        mvc.perform(get(inbox).with(as(Role.ADMIN)).param("search", "%"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
    }

    @Test
    void mailboxSearchFindsLiteralBodyAndAnswerTextAndSkipsTrash() throws Exception {
        String search = "  aws%_!  ";
        String pattern = MailSearch.pattern(search);
        Member member = members.saveAndFlush(Member.builder().name("문의 회원").email("handoff@example.test").build());
        var guest = inquiryRepository.saveAndFlush(guest("이메일 문의").content("요청 AWS%_! 본문")
                .resendEmailId(UUID.randomUUID().toString()).build());
        var handoff = guest("상담 이관").member(member).aiRequestId(UUID.randomUUID().toString()).build();
        handoff.answer("답변 Aws%_! 확인");
        inquiryRepository.saveAndFlush(handoff);
        inquiryRepository.saveAndFlush(guest("테스트").content("AWS%X! · AWSZ_!").build());
        inquiryRepository.saveAndFlush(guest("삭제됨").content("AWS%_!").deletedAt(LocalDateTime.now()).build());
        var inbox = inquiryRepository.searchForAdmin(pattern, PageRequest.of(0, 1));
        assertThat(inbox.getTotalElements()).isEqualTo(2);
        assertThat(inbox.getContent()).extracting(Inquiry::getId).containsExactly(handoff.getId());
        mvc.perform(get("/api/inquiries/admin/all").with(as(Role.ADMIN)).param("search", search))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(2))
                .andExpect(jsonPath("$.data.content[1].id").value(guest.getId()));

        var sent = sentMail.saveAndFlush(sent("내용 AWS%_!").build());
        sentMail.saveAndFlush(sent("AWS%X! · AWSZ_!").build());
        sentMail.saveAndFlush(sent("AWS%_!").deletedAt(LocalDateTime.now()).build());
        mvc.perform(get("/api/admin/mail/sent").with(as(Role.ADMIN)).param("search", search))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(sent.getId()));
        for (String path : List.of("/api/admin/mail/sent", "/api/inquiries/admin/all")) {
            mvc.perform(get(path).with(as(Role.BUSINESS)).param("search", search)).andExpect(status().isForbidden());
            mvc.perform(get(path).with(as(Role.ADMIN)).param("search", "a".repeat(101))).andExpect(status().isBadRequest());
            mvc.perform(get(path).with(as(Role.ADMIN)).param("search", "a\nb")).andExpect(status().isBadRequest());
        }
    }

    @Test
    void searchingForAnArchivedReplyDoesNotRevealItsCopyAfterTrashOrDeletion() throws Exception {
        var inquiry = inquiryRepository.saveAndFlush(guest("일반 제목").build());
        when(mailSender.createMimeMessage()).thenReturn(new MimeMessage(Session.getInstance(new Properties())));
        mvc.perform(reply(inquiry, Role.ADMIN).content("{\"answer\":\"별도 보관 검색어\"}")).andExpect(status().isOk());
        var page = PageRequest.of(0, 10);
        String pattern = MailSearch.pattern("별도 보관 검색어");
        assertThat(inquiryRepository.searchForAdmin(pattern, page)).extracting(Inquiry::getId).containsExactly(inquiry.getId());
        var reply = sentMail.searchForAdmin(pattern, page).getContent().getFirst();
        reply.softDelete();
        sentMail.saveAndFlush(reply);
        assertThat(sentMail.searchForAdmin(pattern, page)).isEmpty();
        assertThat(inquiryRepository.searchForAdmin(pattern, page)).isEmpty();
        sentMail.delete(reply);
        sentMail.flush();
        assertThat(inquiryRepository.searchForAdmin(pattern, page)).isEmpty();
    }

    private static AdminSentMail.AdminSentMailBuilder sent(String body) {
        return AdminSentMail.builder().toEmail("guest-mailbox@example.test").subject("제목").body(body);
    }

    @Test
    void adminReplySendsToTheRegisteredAddressAndOnlyOnce() throws Exception {
        Member member = members.saveAndFlush(Member.builder().name("문의 회원").email("member-mailbox@example.test").build());
        Inquiry inquiry = inquiryRepository.saveAndFlush(guest("회원 문의").member(member).build());
        MimeMessage email = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(email);

        mvc.perform(reply(inquiry, Role.BUSINESS)).andExpect(status().isForbidden());
        verifyNoInteractions(mailSender);
        mvc.perform(reply(inquiry, Role.ADMIN)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ANSWERED"));
        mvc.perform(reply(inquiry, Role.ADMIN)).andExpect(status().isConflict());

        verify(mailSender).send(email);
        assertThat(email.getAllRecipients()).extracting(Object::toString).containsExactly(member.getEmail());
        assertThat(sentMail.findByDeletedAtIsNullOrderBySentAtDesc(PageRequest.of(0, 20)).getContent())
                .anyMatch(sent -> sent.getToEmail().equals(member.getEmail()) && sent.getBody().equals("확인했어요."));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void aFailedSendLeavesTheInquiryPending() throws Exception {
        Inquiry inquiry = inquiryRepository.saveAndFlush(guest("발송 실패 확인").build());
        MimeMessage email = new MimeMessage(Session.getInstance(new Properties()));
        when(mailSender.createMimeMessage()).thenReturn(email);
        doThrow(new MailSendException("Synthetic failure")).when(mailSender).send(any(MimeMessage.class));
        long sentBefore = sentMail.count();

        try {
            mvc.perform(reply(inquiry, Role.ADMIN)).andExpect(status().is5xxServerError());

            assertThat(email.getAllRecipients()).extracting(Object::toString).containsExactly(inquiry.getGuestEmail());
            assertThat(inquiryRepository.findById(inquiry.getId()).orElseThrow().getStatus())
                    .isEqualTo(Inquiry.InquiryStatus.PENDING);
            assertThat(sentMail.count()).isEqualTo(sentBefore);
        } finally {
            inquiryRepository.deleteById(inquiry.getId());
        }
    }

    private static Inquiry.InquiryBuilder guest(String title) {
        return Inquiry.builder().guestName("문의 손님").guestEmail("guest-mailbox@example.test")
                .category(Inquiry.InquiryCategory.ETC).title(title).content("합성 문의 내용");
    }

    private static RequestPostProcessor as(Role role) {
        var user = Member.builder().id(9L).role(role).build();
        return authentication(new UsernamePasswordAuthenticationToken(user, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    private static MockHttpServletRequestBuilder reply(Inquiry inquiry, Role role) {
        return post("/api/inquiries/admin/{id}/reply", inquiry.getId()).with(as(role)).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{\"answer\":\"확인했어요.\"}");
    }
}
