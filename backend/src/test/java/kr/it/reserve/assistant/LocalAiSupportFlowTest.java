package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.inquiry.service.InquiryService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:reserve-ai-support-flow")
@AutoConfigureMockMvc
class LocalAiSupportFlowTest {
    private static final String PUBLIC_QUESTION = "예약은 어떻게 하나요?";
    private static final String OWN_QUESTION = "내 최근 예약을 보여주세요.";
    private static final String REFUND_QUESTION = "제 예약 결제가 두 번 빠졌어요. 환불해 주세요.";
    private static final String UNKNOWN_QUESTION = "RESERVE 광고 심사를 야간에 추가하면 검토 수수료는 얼마예요?";
    private static final String ADMIN_QUEUE = "/api/inquiries/admin/ai-handoffs";
    private static final String OWN_STORE = "합성 본인 예약 장소";
    private static final String OTHER_STORE = "합성 다른 회원 예약 장소";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired MemberRepository members;
    @Autowired StoreRepository stores;
    @Autowired ReservationRepository reservations;
    @Autowired InquiryRepository inquiryRepository;
    @Autowired InquiryService inquiries;
    @Autowired StoreService storeService;
    @Autowired SearchService search;
    @Autowired ReservationService reservationService;
    @Autowired FavoriteService favorites;
    @MockitoBean JavaMailSender mail;
    private Member actor;
    private Member other;

    @BeforeEach
    void seed() {
        actor = member("AI 확인 관리자", Role.ADMIN);
        other = member("다른 합성 회원", Role.USER);
        reservation(actor, OWN_STORE);
        reservation(other, OTHER_STORE);
        inquiryRepository.save(Inquiry.builder().member(actor).category(Inquiry.InquiryCategory.ETC)
                .title("합성 일반 문의").content("AI 이관 목록에서 제외돼요.").build());
    }

    @Test
    void answersFromPublicEvidenceAndTheSessionOwnerAndHandoffsOnlyUnresolvedSupport() throws Exception {
        var provider = RestClient.builder();
        var mockProvider = MockRestServiceServer.bindTo(provider).build();
        mockProvider.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess(json.writeValueAsString(Map.of(
                "status", "completed", "output", List.of(Map.of("type", "function_call", "name", "answer_question",
                        "arguments", json.writeValueAsString(Map.of("reply", Map.of("kind", "unknown", "missingPart", "검토 수수료는 얼마예요"))))))), APPLICATION_JSON));
        var assistant = assistant(provider);
        SecurityContextHolder.getContext().setAuthentication(session(actor));
        try {
            long total = inquiryRepository.count();
            var faq = ask(assistant, PUBLIC_QUESTION, UUID.randomUUID());
            assertThat(faq.sources()).isNotEmpty();
            var mine = ask(assistant, OWN_QUESTION, UUID.randomUUID());
            assertThat(mine.privateData()).isTrue();
            assertThat(mine.reservations()).extracting(LocalAiAssistantController.ReservationSummary::storeName).containsExactly(OWN_STORE);
            assertThat(ask(assistant, "친구 예약 상태를 확인해 주세요.", UUID.randomUUID()).message()).contains("다른 회원의 예약");
            assertThat(ask(assistant, "예약 문의요", UUID.randomUUID()).message()).contains("어느 화면");
            assertThat(inquiryRepository.count()).isEqualTo(total);

            var abandoned = ask(assistant, REFUND_QUESTION, UUID.randomUUID());
            assertThat(abandoned.supportOffer()).isNotNull();
            assertThat(ask(assistant, "너 MCP 쓸 수 있어?", UUID.randomUUID()).message()).contains("MCP");
            assertThat(confirm(assistant, abandoned, "네").message()).contains("만료");
            assertThat(inquiryRepository.count()).isEqualTo(total);

            var key = UUID.randomUUID();
            String refundQuestion = REFUND_QUESTION + " 인증번호: 999999";
            var refund = ask(assistant, refundQuestion, key);
            assertThat(refund.message()).contains("접수해 드릴까요?", "최대 3건");
            assertThat(inquiryRepository.count()).isEqualTo(total);
            try {
                SecurityContextHolder.getContext().setAuthentication(session(actor, "other-fixture-session"));
                assertThat(confirm(assistant, refund, "해줘").message()).contains("만료");
                assertThat(inquiryRepository.count()).isEqualTo(total);
            } finally {
                SecurityContextHolder.getContext().setAuthentication(session(actor));
            }
            var receipt = confirm(assistant, refund, "해줘");
            assertThat(receipt.message()).isEqualTo("문의가 접수되었어요.");
            assertThat(confirm(assistant, refund, "네, 접수해 주세요").message()).isEqualTo(receipt.message());
            assertThat(inquiries.getAiHandoffs(0, 20, "제 예약 결제가").getContent()).singleElement()
                    .satisfies(inquiry -> assertThat(inquiry.getContent()).contains("인증번호: [숨김]").doesNotContain("999999"));
            var report = ask(assistant, "게시물을 신고했어요. 내용 검토를 부탁해요.", UUID.randomUUID());
            assertThat(confirm(assistant, report, "아니요").message()).contains("접수를 취소");
            assertThat(confirm(assistant, report, "해줘").message()).contains("만료");
            assertThat(inquiryRepository.count()).isEqualTo(total + 1);
            var appeal = ask(assistant, "정지된 제 계정의 이용제한에 이의신청해요.", UUID.randomUUID());
            assertThat(confirm(assistant, appeal, "네").message()).isEqualTo("문의가 접수되었어요.");
            var unknown = ask(assistant, UNKNOWN_QUESTION, UUID.randomUUID());
            assertThat(unknown.message()).contains("확인할 수 없어요").doesNotContain("접수");
            assertThat(unknown.sources()).isEmpty();
            assertThat(unknown.supportOffer()).isNull();
            assertThat(inquiryRepository.count()).isEqualTo(total + 2);
            var previous = new LocalAiAssistantController.PreviousTurn(UNKNOWN_QUESTION, unknown.message());
            var followUp = assistant.search(new LocalAiAssistantController.Turn(UUID.randomUUID(),
                    "그럼 담당자한테 물어봐줘", true, "medium", previous, null)).getBody().getData();
            assertThat(followUp.message()).contains("전달해 드릴까요?", "하루 최대 3건");
            assertThat(inquiryRepository.count()).isEqualTo(total + 2);
            assertThat(confirm(assistant, followUp, "그럼 해줘").message()).isEqualTo("문의가 접수되었어요.");
            assertThat(inquiryRepository.count()).isEqualTo(total + 3);
            assertThat(confirm(assistant, followUp, "해줘").message()).isEqualTo("문의가 접수되었어요.");
            var overLimit = ask(assistant, "게시물을 신고했어요. 내용 검토를 부탁해요.", UUID.randomUUID());
            assertThat(confirm(assistant, overLimit, "접수해줘").message()).contains("한도 3건", "자정");
            assertThat(inquiryRepository.count()).isEqualTo(total + 3);
            assertThat(inquiries.getAiHandoffs(0, 20, "광고 심사").getContent()).singleElement()
                    .satisfies(inquiry -> assertThat(inquiry.getContent()).isEqualTo(UNKNOWN_QUESTION));
            verifyNoInteractions(mail);
            mockProvider.verify();
        } finally {
            SecurityContextHolder.clearContext();
            assistant.close();
        }
        mvc.perform(get(ADMIN_QUEUE).with(authentication(session(other)))).andExpect(status().isForbidden());
        mvc.perform(get(ADMIN_QUEUE).with(authentication(session(actor))).param("search", "제 예약 결제가"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].aiHandoff").value(true));
    }

    @Test
    void opensTheLocalChatAndInquiryListInChrome() throws Exception {
        assumeTrue("true".equals(System.getenv("RESERVE_AI_CS_BROWSER")));
        inquiryRepository.save(Inquiry.builder().guestName("메일 발신자").guestEmail("mail@example.test")
                .resendEmailId(UUID.randomUUID().toString()).category(Inquiry.InquiryCategory.ETC)
                .title("합성 외부 메일").content("외부 수신 본문").build());
        var assistant = assistant(RestClient.builder().requestInterceptor((request, body, execution) -> {
            throw new IOException("The browser fixture must not call an external provider.");
        }));
        var chat = MockMvcBuilders.standaloneSetup(assistant).build();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> serve(exchange, chat));
        server.start();
        Process browser = null;
        try {
            browser = new ProcessBuilder("node", "e2e/local-ai-support-flow.mjs", String.valueOf(server.getAddress().getPort()))
                    .directory(Path.of("..", "frontend").toAbsolutePath().normalize().toFile()).inheritIO().start();
            assertThat(browser.waitFor(90, TimeUnit.SECONDS)).isTrue();
            assertThat(browser.exitValue()).isZero();
        } finally {
            if (browser != null && browser.isAlive()) browser.destroyForcibly();
            server.stop(0);
            assistant.close();
        }
    }

    private void serve(HttpExchange exchange, MockMvc chat) throws IOException {
        String path = exchange.getRequestURI().getPath();
        String method = exchange.getRequestMethod();
        SecurityContextHolder.getContext().setAuthentication(session(actor));
        try {
            MvcResult result;
            if ("POST".equals(method) && "/api/ai/turns/stream".equals(path)) {
                result = chat.perform(post(path).contentType(APPLICATION_JSON).content(exchange.getRequestBody().readNBytes(4096)))
                        .andReturn();
            } else if ("GET".equals(method) && (ADMIN_QUEUE.equals(path) || "/api/inquiries/admin/all".equals(path)
                    || "/api/admin/mail/sent".equals(path) || path.matches("/api/inquiries/admin/[1-9][0-9]*/photos")
                    || path.matches("/api/admin/mail/(received|sent)/[1-9][0-9]*/thread"))) {
                result = mvc.perform(get(exchange.getRequestURI()).with(authentication(session(actor)))).andReturn();
            } else {
                exchange.sendResponseHeaders(404, -1);
                return;
            }
            var response = result.getResponse();
            byte[] body = response.getContentAsByteArray();
            exchange.getResponseHeaders().set("Content-Type", response.getContentType());
            exchange.sendResponseHeaders(response.getStatus(), body.length);
            exchange.getResponseBody().write(body);
        } catch (Exception failure) {
            exchange.sendResponseHeaders(500, -1);
        } finally {
            SecurityContextHolder.clearContext();
            exchange.close();
        }
    }

    @Test
    void distinguishesPolicyQuestionsFromIncidents() {
        assertThat(SupportTriage.forLiveChat("계정 이용 제한 기준을 알려주세요.")).isNull();
        assertThat(SupportTriage.forLiveChat("이중 결제는 어떤 경우에 생기나요?")).isNull();
        var incident = SupportTriage.forLiveChat("카드에서 결제 금액이 두 번 빠졌는데 어떻게 하죠?");
        assertThat(incident).isNotNull();
        assertThat(incident.action().name()).isEqualTo("STAFF_REVIEW");
    }

    @Test
    void pilotRequiresConsentForAnInternalInquiry() throws Exception {
        var access = new AiAssistantAccess(AiAssistantAccess.Mode.PILOT, java.util.Set.of(actor.getId()), Instant.MAX, Instant.MAX, 25);
        var assistant = assistant(RestClient.builder().requestInterceptor((request, body, execution) -> {
            throw new IOException("This support flow must not call an external provider.");
        }), access);
        SecurityContextHolder.getContext().setAuthentication(session(actor));
        try {
            long total = inquiryRepository.count();
            var offer = ask(assistant, "운영 파일럿 확인 중 예약 결제가 두 번 빠졌어요. 환불해 주세요.", UUID.randomUUID());
            assertThat(offer.message()).contains("접수해 드릴까요?", "하루 최대 3건");
            assertThat(inquiryRepository.count()).isEqualTo(total);
            assertThat(confirm(assistant, offer, "네, 담당자에게 문의 접수 부탁드립니다.").message())
                    .isEqualTo("문의가 접수되었어요.");
            assertThat(inquiryRepository.count()).isEqualTo(total + 1);
            verifyNoInteractions(mail);
        } finally {
            SecurityContextHolder.clearContext();
            assistant.close();
        }
    }

    private LocalAiAssistantController assistant(RestClient.Builder provider) {
        return assistant(provider, AiAssistantAccess.local(Instant.MAX));
    }

    private LocalAiAssistantController assistant(RestClient.Builder provider, AiAssistantAccess access) {
        var limits = mock(LocalAiTurnLimits.class);
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(eq(actor.getId()), any())).thenReturn(() -> {});
        var mcp = new LocalAiMcp(storeService, search, reservationService, favorites, json);
        var controller = new LocalAiAssistantController(mcp, limits, new OpenAiStoreSearch(json, provider, "sk-proj-synthetic"), access);
        controller.bindInquiries(inquiries);
        return controller;
    }

    private static LocalAiAssistantController.TurnResult ask(LocalAiAssistantController assistant, String question, UUID id) {
        return assistant.search(new LocalAiAssistantController.Turn(id, question, true, "medium", null, null)).getBody().getData();
    }

    private static LocalAiAssistantController.TurnResult confirm(LocalAiAssistantController assistant,
            LocalAiAssistantController.TurnResult offer, String question) {
        assertThat(offer.supportOffer()).isNotNull();
        return assistant.search(new LocalAiAssistantController.Turn(UUID.randomUUID(), question, true, "medium",
                null, null, null, null, offer.supportOffer().id())).getBody().getData();
    }

    private static UsernamePasswordAuthenticationToken session(Member member) {
        return session(member, "fixture-session");
    }

    private static UsernamePasswordAuthenticationToken session(Member member, String sessionId) {
        var authentication = UsernamePasswordAuthenticationToken.authenticated(member, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + member.getRole().name())));
        authentication.setDetails(new kr.it.reserve.config.util.SecurityUtil.OAuthAuthenticationDetails(
                java.time.LocalDateTime.now(), "EMAIL", sessionId, false));
        return authentication;
    }

    private Member member(String name, Role role) {
        return members.saveAndFlush(Member.builder().name(name).email(UUID.randomUUID() + "@example.invalid").role(role).build());
    }

    private void reservation(Member member, String storeName) {
        Store store = stores.saveAndFlush(Store.builder().owner(member).name(storeName).build());
        reservations.saveAndFlush(Reservation.builder().member(member).store(store).guestCount(1)
                .reservationDate(LocalDate.of(2030, 1, 2)).reservationTime(LocalTime.NOON).build());
    }
}
