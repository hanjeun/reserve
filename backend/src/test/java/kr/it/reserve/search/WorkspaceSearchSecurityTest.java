package kr.it.reserve.search;

import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MemberStatus;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.hamcrest.Matchers.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class WorkspaceSearchSecurityTest {
    @Autowired MockMvc mvc;
    @Autowired MemberRepository members;
    @Autowired InquiryRepository inbox;
    @Autowired AdminSentMailRepository sent;
    @MockitoBean RateLimiter limiter;
    private final List<Long> receivedIds = new ArrayList<>();
    private final List<Long> sentIds = new ArrayList<>();
    private final String needle = "aws%_!" + UUID.randomUUID().toString().substring(0, 8);
    private Member admin;

    @BeforeEach void prepare() {
        when(limiter.tryConsume(anyString(), any())).thenReturn(true);
        admin = members.saveAndFlush(Member.builder().name("관리자").role(Role.ADMIN).termsAgreed(true)
                .email(UUID.randomUUID() + "@example.test").build());
    }

    @AfterEach void removeFixtures() {
        inbox.deleteAllById(receivedIds);
        sent.deleteAllById(sentIds);
        members.deleteById(admin.getId());
    }

    private MockHttpServletRequestBuilder request(String prefix, Member member, String term, String scope) {
        var input = post(prefix + "/search/workspace").contentType("application/json")
                .content("{\"keyword\":\"" + term + "\",\"scope\":\"" + scope + "\"}");
        if (member == null) return input;
        return input.with(authentication(new UsernamePasswordAuthenticationToken(member, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + member.getRole().name())))));
    }

    @ParameterizedTest @ValueSource(strings = {"/api", "/api/v1"})
    void rejectsAnonymousOrdinaryAccountsAndCrossOriginPosts(String prefix) throws Exception {
        mvc.perform(request(prefix, null, needle, "mail")).andExpect(status().isUnauthorized());
        var user = Member.builder().id(admin.getId()).role(Role.USER).termsAgreed(true).build();
        mvc.perform(request(prefix, user, needle, "all").param("role", "ADMIN")).andExpect(status().isForbidden());
        mvc.perform(request(prefix, admin, needle, "mail").header("Origin", "https://outside.invalid"))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest @ValueSource(strings = {"/api", "/api/v1"})
    void openingAdminDocumentsFromAResultStillRequiresAdminOnEveryRead(String prefix) throws Exception {
        var paths = List.of("/business-verification/admin/1/license", "/inquiries/admin/all", "/inquiries/admin/ai-handoffs", "/inquiries/admin/1",
                "/admin/mail/sent", "/admin/mail/received/1/thread", "/admin/mail/sent/1/thread",
                "/admin/mail/received/1/raw", "/admin/mail/received/1/original",
                "/admin/mail/received/1/original/attachments/" + UUID.randomUUID(),
                "/admin/mail/received/1/attachments", "/admin/mail/sent/1/attachments",
                "/admin/mail/received/1/attachments/2", "/admin/mail/sent/1/attachments/2");
        for (var path : paths) mvc.perform(get(prefix + path)).andExpect(status().isUnauthorized());
        for (var role : List.of(Role.USER, Role.BUSINESS)) {
            admin.setRole(role);
            var viewer = members.saveAndFlush(admin);
            var principal = new UsernamePasswordAuthenticationToken(viewer, null,
                    List.of(new SimpleGrantedAuthority("ROLE_" + role.name())));
            for (var path : paths) {
                mvc.perform(get(prefix + path).param("search", needle).param("preview", "true")
                        .with(authentication(principal))).andExpect(status().isForbidden());
            }
        }
    }

    @Test void mailSearchUsesTheSameInstantAsMailDetailsAcrossSeoulMidnight() throws Exception {
        for (String timestamp : List.of("2026-12-24T05:37:42Z", "2026-12-24T15:01:02Z")) {
            var item = sent.saveAndFlush(AdminSentMail.builder().toEmail("test@example.test")
                    .subject("예약 변경").body(needle)
                    .sentAt(LocalDateTime.ofInstant(Instant.parse(timestamp), ZoneId.systemDefault())).build());
            sentIds.add(item.getId());
        }
        var dates = new ArrayList<String>();
        for (boolean external : List.of(true, false)) {
            var row = inbox.saveAndFlush(Inquiry.builder().category(Inquiry.InquiryCategory.ETC)
                    .resendEmailId(external ? UUID.randomUUID().toString() : null)
                    .guestEmail("test@example.test").title("예약 변경").content(needle).build());
            receivedIds.add(row.getId());
            dates.add(row.getCreatedAt().atZone(ZoneId.systemDefault()).withZoneSameInstant(ZoneId.of("Asia/Seoul"))
                    .format(DateTimeFormatter.ofPattern("yyyy.MM.dd HH:mm")));
        }
        mvc.perform(request("/api", admin, needle, "mail"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.groups[0].items[0].description").value(dates.getFirst()))
                .andExpect(jsonPath("$.data.groups[1].key").value("sentMail"))
                .andExpect(jsonPath("$.data.groups[1].items[0].description").value("2026.12.25 00:01"))
                .andExpect(jsonPath("$.data.groups[1].items[1].description").value("2026.12.24 14:37"))
                .andExpect(jsonPath("$.data.groups[2].items[0].description").value(dates.getLast()));
    }

    @Test void sendingAdminAuthorityForANonAdminPrincipalIsInsufficient() throws Exception {
        admin.setRole(Role.BUSINESS);
        var viewer = members.saveAndFlush(admin);
        var stale = new UsernamePasswordAuthenticationToken(viewer, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        mvc.perform(request("/api/v1", null, needle, "mail").with(authentication(stale)))
                .andExpect(status().isForbidden());
    }

    @Test void currentRoleTermsAndSuspensionAreCheckedIndependentlyOfThePrincipal() throws Exception {
        Member row = members.findById(admin.getId()).orElseThrow();
        row.setRole(Role.BUSINESS);
        members.saveAndFlush(row);
        mvc.perform(request("/api", admin, needle, "all")).andExpect(status().isForbidden());
        for (String scope : List.of("mail", "admin"))
            mvc.perform(request("/api", row, needle, scope)).andExpect(status().isForbidden());
        mvc.perform(request("/api", row, needle, "all").param("memberId", "999").param("role", "ADMIN"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.groups.length()").value(6))
                .andExpect(jsonPath("$.data.groups[*].key", not(hasItem("receivedMail"))))
                .andExpect(jsonPath("$.data.groups[*].error.status").isEmpty());
        row.setRole(Role.ADMIN);
        row.setTermsAgreed(false);
        members.saveAndFlush(row);
        mvc.perform(request("/api", admin, needle, "mail")).andExpect(status().isForbidden());
        row.setTermsAgreed(true);
        row.setStatus(MemberStatus.SUSPENDED);
        row.setSuspendedUntil(LocalDateTime.now().plusHours(1));
        members.saveAndFlush(row);
        mvc.perform(request("/api", admin, needle, "all")).andExpect(status().isForbidden());
        row.setStatus(MemberStatus.ACTIVE);
        row.setDeletedAt(LocalDateTime.now());
        members.saveAndFlush(row);
        mvc.perform(request("/api", admin, needle, "mail")).andExpect(status().isForbidden());
    }

    @Test void separatesSourcesAndShowsOnlyMatchingSafeSubjects() throws Exception {
        String term = "창가 좌석";
        for (String origin : List.of("external", "site", "handoff")) {
            var row = Inquiry.builder().category(Inquiry.InquiryCategory.ETC)
                    .title(term + " " + origin).content("hidden-content").guestEmail("private@example.test");
            if (origin.equals("external")) row.resendEmailId(UUID.randomUUID().toString());
            if (origin.equals("handoff")) row.member(admin).aiRequestId(UUID.randomUUID().toString());
            receivedIds.add(inbox.saveAndFlush(row.build()).getId());
        }
        for (String title : List.of(term + " 예약 안내", term + " 인증번호 940135", term + " private@example.test")) {
            sentIds.add(sent.saveAndFlush(AdminSentMail.builder().subject(title).toEmail("private@example.test")
                    .body("hidden-content").build()).getId());
        }
        mvc.perform(request("/api", admin, term, "mail")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data.groups[0].items.length()").value(1))
                .andExpect(jsonPath("$.data.groups[0].items[0].title").value(term + " external"))
                .andExpect(jsonPath("$.data.groups[1].items[*].title", hasItem(term + " 예약 안내")))
                .andExpect(jsonPath("$.data.groups[2].items.length()").value(2))
                .andExpect(jsonPath("$.data.groups[2].items[*].title", hasItem(term + " site")))
                .andExpect(jsonPath("$.data.groups[2].items[*].title", hasItem(term + " handoff")))
                .andExpect(jsonPath("$.data.groups[2].items[0].path").value("/admin?tab=inquiries"))
                .andExpect(content().string(not(containsString("940135"))))
                .andExpect(content().string(not(containsString("private@"))))
                .andExpect(content().string(not(containsString("hidden-content"))));
    }

    @Test void onlyBoundedLiteralMatchesAndSafeMetadataLeaveTheMailbox() throws Exception {
        for (int i = 0; i < 8; i++) {
            var mail = inbox.saveAndFlush(Inquiry.builder().category(Inquiry.InquiryCategory.ETC)
                    .guestEmail("sensitive@example.test").resendEmailId(UUID.randomUUID().toString()).title("private-title")
                    .content(needle.toUpperCase(java.util.Locale.ROOT) + " private-content").build());
            receivedIds.add(mail.getId());
        }
        for (int i = 0; i < 3; i++) {
            var mail = sent.saveAndFlush(AdminSentMail.builder().toEmail("sensitive@example.test").subject("private-title")
                    .body((i == 2 ? needle.replace("%_", "XX") : needle) + " private-content")
                    .deletedAt(i == 1 ? LocalDateTime.now() : null).build());
            sentIds.add(mail.getId());
        }
        mvc.perform(request("/api/v1", admin, needle, "all"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data.groups.length()").value(14))
                .andExpect(jsonPath("$.data.groups[*].error.status").isEmpty())
                .andExpect(jsonPath("$.data.groups[0].items.length()").value(5))
                .andExpect(jsonPath("$.data.groups[0].hasMore").value(true))
                .andExpect(jsonPath("$.data.groups[0].items[0].path").value("/admin?tab=mailbox&mailFolder=received"))
                .andExpect(jsonPath("$.data.groups[1].items.length()").value(1))
                .andExpect(jsonPath("$.data.groups[1].items[0].id").value(sentIds.getFirst().intValue()))
                .andExpect(content().string(not(containsString("private-"))))
                .andExpect(content().string(not(containsString("sensitive@"))));
    }

    @Test void rejectsBadScopesShortTermsControlsAndRateLimitedReads() throws Exception {
        for (String invalid : List.of(" ", "a", "a".repeat(101), "ab\\ncd"))
            mvc.perform(request("/api", admin, invalid, "all")).andExpect(status().isBadRequest());
        mvc.perform(request("/api", admin, needle, "trash")).andExpect(status().isBadRequest());
        when(limiter.tryConsume(anyString(), eq(RateLimiter.Policy.SEARCH_WORKSPACE_IP))).thenReturn(false);
        mvc.perform(request("/api", admin, needle, "all")).andExpect(status().isTooManyRequests());
        verify(limiter, atLeastOnce()).tryConsume(admin.getId().toString(), RateLimiter.Policy.SEARCH_WORKSPACE_MEMBER);
        when(limiter.tryConsume(anyString(), eq(RateLimiter.Policy.SEARCH_WORKSPACE_MEMBER))).thenReturn(false);
        mvc.perform(request("/api", admin, needle, "all")).andExpect(status().isTooManyRequests());
    }
}
