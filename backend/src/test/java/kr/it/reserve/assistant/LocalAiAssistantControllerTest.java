package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.validation.Validation;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.notification.service.ReservationNotificationService;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchFilter;
import kr.it.reserve.search.SearchResponse;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.time.Instant;
import java.time.LocalTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class LocalAiAssistantControllerTest {

    @Test
    void acceptsOnlyProjectAndServiceCredentialsWithoutCallingTheProvider() {
        for (String type : java.util.List.of("proj", "svcacct")) {
            String prefix = "sk-" + type + "-";
            assertThat(new OpenAiStoreSearch(new ObjectMapper(), RestClient.builder(), prefix + "fixture").configured()).isTrue();
            assertThat(new OpenAiStoreSearch(new ObjectMapper(), RestClient.builder(), prefix).configured()).isFalse();
            assertThat(new OpenAiStoreSearch(new ObjectMapper(), RestClient.builder(), prefix + "x\ny").configured()).isFalse();
        }
        assertThat(new OpenAiStoreSearch(new ObjectMapper(), RestClient.builder(), "").configured()).isFalse();
        assertThat(new OpenAiStoreSearch(new ObjectMapper(), RestClient.builder(), "sk-" + "admin-fixture").configured()).isFalse();
    }
    private final UUID id = UUID.randomUUID();
    private final StoreService stores = mock(StoreService.class);
    private final SearchService posts = mock(SearchService.class);
    private final ReservationService reservations = mock(ReservationService.class);
    private final FavoriteService favorites = mock(FavoriteService.class);
    private final LocalAiTurnLimits limits = mock(LocalAiTurnLimits.class);
    private final Runnable release = mock(Runnable.class);
    private final RestClient.Builder client = RestClient.builder();
    private final MockRestServiceServer responses = MockRestServiceServer.bindTo(client).build();
    private final OpenAiStoreSearch model = new OpenAiStoreSearch(new ObjectMapper(), client, "sk-proj-local-test");
    private final ChatService chats = mock(ChatService.class);
    private final ReservationNotificationService notifications = mock(ReservationNotificationService.class);
    private final LocalAiMcp mcp = new LocalAiMcp(stores, posts, reservations, favorites, new ObjectMapper(), chats, notifications);
    private final LocalAiAssistantController controller = new LocalAiAssistantController(mcp, limits, model);

    @ParameterizedTest
    @ValueSource(strings = {"２０２７년 １월 １일 １８시 예약 ２명", "가격이 30,000원이고 50% 환불돼요.",
            "서울역 카페 추천해줘", "가게 지도는 어디에서 열어요?", "별점 4.5 이상인 곳", "2 더하기 3은 얼마야?",
            "메뉴 %EF%BC%92%EC%9D%B8 가격", "예약%20%EF%BC%91%EF%BC%98시"})
    void keepsOrdinaryQuestionsAvailable(String text) {
        assertThat(AiLocationGuard.sensitive(text)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"ＥＰＳＧ：５１７９", "ent\u200bX=000000", "0.0,−0.0", "geo:0,0",
            "000°00′00″", "maps.app.goo.gl/fixture", "ent%2559%253D0000000", "\\u006cat=0",
            "0.00%252C0.00", "000000%20%200000000", "x=000000", "북위 0도",
            "l%E2%80%8Bat=0", "ent%25EF%25BC%25B9=0000000", "\\uff4c\\uff4e\\uff47=0"})
    void blocksCoordinatesEvenInEncodedModelInputs(String text) {
        assertThat(AiLocationGuard.sensitive(text)).isTrue();
    }

    @Test
    void blocksLocationBeforeSpendingModelQuotaAndDoesNotEchoIt() {
        admitAdmin();
        String sensitive = "entX=000000";
        var turn = new LocalAiAssistantController.Turn(id, "이 내용을 영문으로 번역해 줘 " + sensitive, true, "low", null, null);
        assertThatThrownBy(() -> controller.search(turn))
                .isInstanceOfSatisfying(LocalAiFailure.class, failure -> {
                    assertThat(failure.reason()).isEqualTo(LocalAiFailure.Reason.LOCATION_PROTECTED);
                    assertThat(failure.getMessage()).doesNotContain(sensitive);
                });
        verify(limits, never()).reserveProvider(anyLong(), any());
        verify(release).run();
        responses.verify();
    }

    @Test
    void bothTransportsCheckTheEntireRequestBeforeOpeningTheConnection() {
        String question = "이 내용을 영문으로 번역해 줘";
        String pair = "000000,0000000";
        var previous = new LocalAiAssistantController.PreviousTurn("기존 문구", pair);
        var context = new LocalAiSearchContext(null, "ent%2559%253D0000000", null, null, null, null);
        var reasoning = OpenAiStoreSearch.Reasoning.forRequest("low");
        var attempts = List.of(
                new LocalAiAssistantController.Turn(id, "위도=000", true, "low", null, null),
                new LocalAiAssistantController.Turn(id, "l%E2%80%8Bat=0", true, "low", null, null),
                new LocalAiAssistantController.Turn(id, question, true, "low", previous, null),
                new LocalAiAssistantController.Turn(id, question, true, "low", null, null, context),
                new LocalAiAssistantController.Turn(id, question, true, "low", null, null, null, "0.01,-0.02"));
        for (var turn : attempts) {
            assertThatThrownBy(() -> model.respond(turn, false, List.of(), mcp, reasoning))
                    .isInstanceOfSatisfying(LocalAiFailure.class, error ->
                            assertThat(error.reason()).isEqualTo(LocalAiFailure.Reason.LOCATION_PROTECTED));
            assertThatThrownBy(() -> model.stream(turn, false, List.of(), mcp, reasoning, false, ignored -> {}, ignored -> {}))
                    .isInstanceOfSatisfying(LocalAiFailure.class, error ->
                            assertThat(error.reason()).isEqualTo(LocalAiFailure.Reason.LOCATION_PROTECTED));
        }
        var article = new PublicHelp.Article("example", "예시", pair, List.of(), List.of(), List.of(), List.of(), List.of());
        var clean = new LocalAiAssistantController.Turn(id, question, true, "low", null, null);
        assertThatThrownBy(() -> model.respond(clean, false, List.of(article), mcp, reasoning))
                .isInstanceOfSatisfying(LocalAiFailure.class, error ->
                        assertThat(error.reason()).isEqualTo(LocalAiFailure.Reason.LOCATION_PROTECTED));
        responses.verify();
    }

    @AfterEach
    void clearPrincipal() {
        controller.close();
        SecurityContextHolder.clearContext();
    }

    @ParameterizedTest
    @CsvSource({
            "웨이팅 등록하려면 입구 QR을 누구 폰으로 찍죠?,user#qr,손님이 휴대폰으로 스캔",
            "기존 소셜 로그인에 이메일 로그인 추가해도 기록이 유지돼요?,common#account,로그인 및 보안",
            "이전 AI 대화를 다시 열려면 어느 탭이에요?,common#ai,이전 대화",
            "이번 질문만 보내는 설정 어디에 있죠,common#ai,선택 조건",
            "이메일 로그인 연결해도 이용한 기록은 그대로인가요,common#account,이용 내역은 유지",
            "줄서기한 건 어디서 봐요?,user#history,웨이팅 탭",
            "가게 입구의 큐알은 손님이 찍는 건가요,user#qr,손님이 휴대폰으로 스캔",
            "현장 QR은 직원에게 보여줘야 하나요? 아니면 제가 스캔하나요?,user#qr,손님이 휴대폰으로 스캔",
            "확정 예약 큐아르 어딨죠,user#qr,직원에게 보여주세요",
            "체크인 하려고 하는데 예약한 가게 QR 어디서 켜요?,user#qr,방문 체크인 QR",
            "예약 QR 어디서 봐요?,user#qr,직원에게 보여주세요",
            "결제 마감이 제한 없으면 자동 취소 안 되는 건가요,user#reservation,미결제 자동 취소",
            "예약금 없는 매장인데 결제해야 돼요?,user#reservation,결제하지 않아요",
            "최근 검색이 로그아웃하면 사라져요?,common#search,계정 전환",
            "지역 설정은 새로고침하면 유지되나요?,common#search,같은 브라우저 탭",
            "홈에서 전체 지역을 선택하면 탐색에서도 그대로인가요?,common#search,전체 지역",
            "가게에 문의한 답장은 어디서 보나요?,user#history,메시지 화면",
            "로그인 수단은 하나는 남겨야 해요?,common#account,하나 이상",
            "QR 로그인은 어떻게 해요?,common#account,휴대폰 카메라",
            "PC 로그인 큐알은 어디서 찍나요?,common#account,숫자 6자리",
            "나중에 결제하는 가게는 돈을 안 내면 예약이 취소돼요?,user#reservation,자동 취소하지 않아요",
            "가게 자동 임시저장을 끄면 등록 초안은 남아 있나요?,business#draft,기존 초안은 유지",
            "도우미의 대화 내용 삭제를 누르면 현재 대화만 없어져요?,common#ai,현재 대화",
            "다른 계정으로 가면 전에 검색했던 단어가 사라지나요?,common#search,계정 전환"
    })
    void offlineGuideUsesOnePublishedPassageWithoutOpeningAccounts(String question, String path, String evidence) {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", null, null);
        var answer = controller.search(turn).getBody().getData();

        assertThat(answer.sources()).singleElement().satisfies(source -> assertThat(source.path()).isEqualTo("/guide/" + path));
        assertThat(answer.message()).contains(evidence);
        assertThat(answer.privateData()).isFalse();
        assertThat(answer.controls()).isNull();
        assertThat(answer.reservationAction()).isNull();
        assertThat(answer.bookingDraft()).isNull();
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(stores, posts, reservations, favorites, chats, notifications);
    }

    @ParameterizedTest
    @ValueSource(strings = {"로그인 QR을 승인해줘", "웨이팅 QR로 로그인도 돼요?", "예약 QR과 로그인 QR 차이",
            "예약 QR을 열어줘", "예약 QR이 언제 만료돼?", "예약 QR과 현장 접수 QR 둘 다 보여줘",
            "결제 제한 없음이라고 나오면 환불 수수료는?", "로그인 수단 연결하고 내 번호 확인해줘",
            "가게 등록 초안 써줘", "가게 임시저장 찾아서 초안 수정해줘",
            "로그인 수단 하나는 남겨야 하는데 비밀번호 알려줘", "이전 AI 대화를 파일로 받을 수 있어요?",
            "최근 검색 기록을 삭제해줘", "최근 검색 기록 언제까지 복구 가능해요?",
            "로그인 수단 추가하면 할인이 있나요?", "입구 QR로 계좌이체를 할 수 있나요?",
            "예약금 없는 가게에서 결제하면 적립금이 쌓이나요?", "웨이팅 QR을 친구한테 전송해도 돼요?",
            "피드와 가게 임시저장을 다른 브라우저에서 한꺼번에 받을 수 있어요?",
            "현장 QR 누가 찍나요? 어제 누가 왔나요?", "예약 QR 어디서 봐요? 이메일 로그인도 연결해줘", "로그인 수단 연결하면 가입 혜택 있나요?"})
    void guideDoesNotSubstituteInstructionsForExecutionOrMissingConditions(String question) {
        assertThat(mcp.dialogue.localGuide(question)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
            "웨이팅 변경,어떤 웨이팅", "결재 취,결제 취소 방법", "가게 승인 없이 그냥 확정해줘,대신 확정",
            "채팅은 따로 설정이 되나요?,앱의 화면 모드", "내가 찜한 가게도 너가 확인할 수 있어?,조회하지 않았어요"
    })
    void asksForScopeOrGivesGuidanceWithoutPerformingAnAction(String question, String expected) {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var answer = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(answer.message()).contains(expected);
        assertThat(answer.controls()).isNull();
        assertThat(answer.reservationAction()).isNull();
        assertThat(answer.bookingDraft()).isNull();
        verifyNoInteractions(stores, posts, reservations, favorites, chats, notifications);
    }

    @Test
    void proceduralQuestionCanUseTheLocalIndexWithoutAskingForFaqByName() {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        when(index.onDevice()).thenReturn(true);
        when(index.ready()).thenReturn(true);
        String question = "가게를 이용한 뒤 후기는 어디에서 적을 수 있어요?";
        var query = PublicFaqQuery.procedure(question, mcp.help()).orElseThrow();
        var article = mcp.help().exactArticle("리뷰는 언제 작성할 수 있나요?");
        when(index.find(query)).thenReturn(article);
        var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).isEqualTo(article.orElseThrow().a());
        assertThat(result.sources()).containsExactly(article.orElseThrow().source());
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(reservations, favorites, notifications);
        responses.verify();
    }

    @Test
    void ordinaryHelpCannotStartAnExternalEmbeddingRequestInOfflineMode() {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var turn = new LocalAiAssistantController.Turn(id, "방문한 뒤 리뷰는 어느 메뉴에서 쓰나요?", true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.sources()).isEmpty();
        verify(index, org.mockito.Mockito.never()).cached(any());
        verify(index, org.mockito.Mockito.never()).find(any());
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(reservations, favorites, notifications);
        responses.verify();
    }

    @Test
    void offlineExplanationUsesOnlyTheCurrentQuestionAndKeepsTheDeviceFallback() {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        String question = "얼음이 물에 뜨는 이유를 한 문장으로 설명해 줘.";
        var turn = new LocalAiAssistantController.Turn(id, question, true, "low", null, null);
        when(qwen.starting()).thenReturn(true);
        var loading = controller.status().getBody().getData();
        assertThat(loading.localModel()).isNull();
        assertThat(loading.localModelLoading()).isTrue();
        assertThat(controller.search(turn).getBody().getData().deviceExplanation()).isTrue();
        when(qwen.ready()).thenReturn(true);
        when(qwen.explain(question, "low")).thenReturn("얼음은 물보다 밀도가 낮아요.", (String) null);
        var status = controller.status().getBody().getData();
        assertThat(status.localModel()).isEqualTo("Qwen3.5 4B");
        assertThat(status.localModelLoading()).isFalse();
        assertThat(status.providerName()).isNull();
        var result = controller.search(turn).getBody().getData();
        assertThat(result.message()).contains("밀도");
        assertThat(result.privateData()).isTrue();
        assertThat(result.deviceExplanation()).isFalse();
        assertThat(result.controls()).isNull();
        assertThat(controller.search(turn).getBody().getData().deviceExplanation()).isTrue();
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(chats, notifications, reservations);
    }

    @Test
    void localPromptHasAtMostOneSafeTurnAndNoTools() {
        var previous = new LocalAiAssistantController.PreviousTurn("얼음은 왜 떠요?", "밀도가 낮기 때문이에요.");
        var messages = LocalQwen.messages("지침", "더 쉽게 말해줘", previous);
        assertThat(messages).extracting(m -> m.get("role")).containsExactly("system", "user", "assistant", "user");
        assertThat(messages).extracting(m -> m.get("content")).containsExactly("지침", previous.question(), previous.answer(), "더 쉽게 말해줘");
        var single = LocalQwen.messages("지침", "더 쉽게 말해줘", null);
        assertThat(single).hasSize(2);
        for (var sensitive : List.of(
                new LocalAiAssistantController.PreviousTurn("내 예약", "내일이에요."),
                new LocalAiAssistantController.PreviousTurn("안녕", "인증 번호는 123456이에요."),
                new LocalAiAssistantController.PreviousTurn("안녕", "고객 이름과 주소예요."),
                new LocalAiAssistantController.PreviousTurn("왜요?", "두 곳이에요.", true),
                new LocalAiAssistantController.PreviousTurn("안녕", "https://example.test 링크예요."),
                new LocalAiAssistantController.PreviousTurn("안녕", "<think>계산 중"))) {
            assertThat(LocalQwen.messages("지침", "더 쉽게 말해줘", sensitive)).isEqualTo(single);
        }
    }

    @Test
    void localAnswerRejectsMixedScriptsAndIncompleteOutput() {
        assertThat(LocalQwen.koreanAnswer(" 물에 떠요. ")).isEqualTo("물에 떠요.");
        assertThat(LocalQwen.koreanAnswer("물이滲透해요.")).isNull();
        assertThat(LocalQwen.koreanAnswer("얼음은 물에 떠요.\n* Check")).isNull();
        assertThat(LocalQwen.koreanAnswer("<think>아직 준비 중")).isNull();
        assertThat(LocalQwen.koreanAnswer("잘못된 링크 https://example.invalid")).isNull();
        assertThat(LocalQwen.koreanAnswer("예약을 신청했어요.")).isNull();
    }

    @Test
    void serviceQuestionsNeverReachTheLocalLanguageModel() {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        var question = new LocalAiAssistantController.Turn(id, "지금 계절 효과 꺼줄 수 있어?", true, "low", null, null);
        assertThat(controller.search(question).getBody().getData().controls()).isNotNull();
        verifyNoInteractions(qwen);
    }

    @ParameterizedTest
    @CsvSource({"내 안 읽은 메시지 보여줘", "읽지 않은 채팅 확인해 줘", "안 읽은 메시지가 몇 개나 있어?"})
    void readsOnlyTheSignedInMembersUnreadCountsWithoutOpeningAConversation(String question) {
        admitAdmin();
        var me = (Member) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        when(chats.totalUnreadCount(me)).thenReturn(4L);
        when(notifications.unread(me)).thenReturn(2L);
        var answer = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(answer.privateData()).isTrue();
        assertThat(answer.controls().kind()).isEqualTo("unread");
        assertThat(answer.message()).contains("메시지 4개", "예약 알림 2개");
        verify(chats).totalUnreadCount(me);
        verify(notifications).unread(me);
        org.mockito.Mockito.verifyNoMoreInteractions(chats, notifications);
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verify(release).run();
    }

    @ParameterizedTest
    @CsvSource({"내 설정 보여줘,read,all,", "내 채팅 설정 확인해줘,read,chat,", "말풍선 색을 보라색으로 바꿔줘,change,bubble,violet",
            "메신저 배경색 알려줘,read,background,", "대화 글자 크기를 아주 크게 해줘,change,font,largest",
            "채팅 배경 민트로 바꿔 줘,change,background,mint", "메시지 미리보기 꺼 줘,change,preview,off",
            "대화 목록 미리보기 켜줘,change,preview,on", "채팅 글자 크기 기본으로 바꿔줘,change,font,default",
            "지금 테마 뭐야?,read,theme,", "채팅 말풍선 색 알려줘,read,bubble,", "현재 표면 스타일 보여줘,read,surface,",
            "화면에 눈 내리는 거 이제 그만 보이게 해 줄 수 없을까?,change,season,off",
            "다크 모드로 바꿔줘,change,theme,dark", "계절 효과 꺼 줘,change,season,off", "리퀴드 글래스 켜줘,change,surface,glass"})
    void preparesOnlyTheRequestedDevicePreference(String question, String kind, String setting, String value) {
        admitAdmin();
        var turn = new ObjectMapper().convertValue(Map.of("requestId", id, "question", question, "shareWithAi", true,
                "reasoningEffort", "medium", "supportsChatPreferences", true), LocalAiAssistantController.Turn.class);
        var answer = controller.search(turn).getBody().getData();
        assertThat(answer.privateData()).isTrue();
        assertThat(answer.controls().kind()).isEqualTo(kind);
        assertThat(answer.controls().setting()).isEqualTo(setting);
        assertThat(answer.controls().value()).isEqualTo(value);
        if ("change".equals(kind)) assertThat(answer.controls().expiresAt()).isGreaterThan(System.currentTimeMillis());
        verifyNoInteractions(chats, notifications, stores, reservations);
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verify(release).run();
    }

    @ParameterizedTest
    @CsvSource({"채팅 설정 알려줘,bubble", "말풍선 색 알려줘,bubble", "다크 모드 켜줘,theme",
            "대화 배경색 알려줘,", "대화 글자 크기 크게 해줘,", "메시지 미리보기 꺼줘,"})
    void keepsOlderTabsOnSupportedControlsWithoutProviderCalls(String question, String setting) {
        admitAdmin();
        var turn = new ObjectMapper().convertValue(Map.of("requestId", id, "question", question, "shareWithAi", true,
                "reasoningEffort", "medium"), LocalAiAssistantController.Turn.class);
        var answer = controller.search(turn).getBody().getData();
        assertThat(answer.privateData()).isTrue();
        if (setting == null) {
            assertThat(answer.controls()).isNull();
            assertThat(answer.message()).contains("새로고침");
        } else {
            assertThat(answer.controls().setting()).isEqualTo(setting);
        }
        verifyNoInteractions(chats, notifications, stores, reservations);
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verify(release).run();
    }

    @ParameterizedTest
    @CsvSource({"수진이랑 나눈 대화 읽고 답장 초안 만들어 줘", "채팅 보여줘", "안 읽은 메시지에 답장해 줘"})
    void requiresExplicitSelectionInsteadOfInferringARecipientOrSendingTextToTheProvider(String question) {
        admitAdmin();
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(result.privateData()).isTrue();
        assertThat(result.controls().kind()).isEqualTo("reply");
        assertThat(result.controls().value()).isNull();
        assertThat(result.message()).doesNotContain(question);
        verifyNoInteractions(chats, notifications);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
    }

    @Test
    void rejectsUntrustedTargetsAndAmbiguousMemberCommands() {
        admitAdmin();
        var me = (Member) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        assertThatThrownBy(() -> mcp.call(me, null, LocalAiMemberTools.UNREAD, Map.of("memberId", 9))).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> mcp.call(me, null, LocalAiMemberTools.CHANGE, Map.of("setting", "theme", "value", "rose"))).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> mcp.call(me, null, LocalAiMemberTools.CHANGE, Map.of("setting", "preview", "value", "large")))
                .isInstanceOf(BusinessException.class);
        for (String text : List.of("남의 안 읽은 메시지 보여줘", "다크 모드 켜지 마", "눈 꺼줘 그리고 결제해줘", "다크 모드 어떻게 켜?",
                "눈 내리는 거 그만 보이게 하지 마", "눈 효과 안 나오게 하는 방법", "눈 효과 안 나오게 해줘 그리고 예약해줘",
                "메시지 미리보기 끄지 마", "채팅 배경색을 민트로 바꾸는 방법", "다른 사람의 대화 글자 크기를 크게 해줘",
                "미리보기 켜 줘", "메시지 미리보기 꺼 줘 그리고 결제해 줘",
                "알림 다 읽음 처리해줘", "확인해줘", "메신저 열어 줘", "답장하지 마", "답장하는 방법")) {
            assertThat(LocalAiMemberTools.parse(text)).as(text).isNull();
        }
        verifyNoInteractions(chats, notifications);
    }

    @Test
    void exactFaqReturnsThePublishedAnswerWithoutProviderAccess() {
        admitAdmin();
        var result = controller.search(new LocalAiAssistantController.Turn(id, "예약은 어떻게 하나요?", true, "high", null, null)).getBody().getData();
        assertThat(result.message()).contains("날짜만 받는 곳은 방문일", "시간 지정형", "회차형");
        assertThat(result.sources()).containsExactly(new LocalAiAssistantController.HelpSource("예약은 어떻게 하나요?", PublicHelp.SOURCE));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"가게 등록하는 법", "아놔 가게 등록하는 법", "아니 가게 등록", "입점 요청 말고 매장 등록 방법"})
    void merchantRegistrationOpensItsPublishedGuideEvenAfterACustomerSuggestion(String question) {
        admitAdmin();
        var prior = new LocalAiAssistantController.PreviousTurn("원하는 가게가 없어요", "원하는 가게를 제안할 수 있어요.");
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "medium", prior, null)).getBody().getData();
        assertThat(result.message()).contains("사업자 인증", "내 가게", "새 가게 등록하기");
        assertThat(result.sources()).extracting(LocalAiAssistantController.HelpSource::title)
                .containsExactly("제가 운영하는 가게는 어떻게 등록하나요?");
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"가게 등록비가 얼마예요?", "매장 등록 승인까지 며칠 걸려요?", "그럼 비용은요?", "그러면 얼마나 걸려요?",
            "혹시 등록비는 얼마인가요?", "그러면 승인까지 기간이 얼마나 걸리나요?"})
    void unverifiedRegistrationCostsAndApprovalTimesStayUnanswered(String question) {
        admitAdmin();
        var prior = new LocalAiAssistantController.PreviousTurn("가게 등록하는 법", "사업자 인증 후 내 가게에서 등록할 수 있어요.");
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "medium", prior, null)).getBody().getData();
        assertThat(result.message()).contains("확인할 수 없어요", "문의하기");
        assertThat(result.sources()).isEmpty();
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"다녀온 뒤 감상은 어디서 남기나요?", "후기는 어떻게 남기나요?"})
    void semanticFaqUsesOneProviderSlotAndReturnsThePublishedSource(String question) {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var article = mcp.help().exactArticle("리뷰는 언제 작성할 수 있나요?");
        when(index.ready()).thenReturn(true);
        var query = PublicFaqQuery.parse("리저브 공개 FAQ: " + question, mcp.help()).orElseThrow();
        when(index.find(query)).thenReturn(article);

        var turn = new LocalAiAssistantController.Turn(id, "리저브 공개 FAQ: " + question, true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).isEqualTo(article.orElseThrow().a());
        assertThat(result.sources()).containsExactly(article.orElseThrow().source());
        var order = org.mockito.Mockito.inOrder(limits, index);
        order.verify(limits).reserveProvider(anyLong(), eq(id));
        order.verify(index).find(query);
        verify(limits, org.mockito.Mockito.never()).reserveLookup(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void cachedSemanticFaqUsesTheLookupLimitAndSkipsTheProvider() {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        String question = "다녀온 뒤 감상은 어디서 남기나요?";
        var article = mcp.help().exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        when(index.cached(question)).thenReturn(java.util.Optional.of(article));

        var turn = new LocalAiAssistantController.Turn(id, "리저브 공개 FAQ: " + question, true, "high", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.sources()).containsExactly(article.source());
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        verify(index, org.mockito.Mockito.never()).find(any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"예약은 어떻게 하나요?", "예약 방법"})
    void explicitPublicFaqReturnsCanonicalQuestionAndAliasWithOnlyTheLookupBudget(String question) {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var turn = new LocalAiAssistantController.Turn(id, "리저브 공개 FAQ: " + question, true, "high", null, null);
        var article = mcp.help().exactArticle("예약은 어떻게 하나요?").orElseThrow();
        var answer = controller.search(turn).getBody().getData();
        assertThat(answer.message()).isEqualTo(article.a());
        assertThat(answer.sources()).containsExactly(article.source());
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(index);
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({
        "리저브 공개 FAQ: 처음 방문할 매장의 자리를 미리 잡는 절차, booking",
        "리저브 FAQ: 제가 운영하는 가게는 어떻게 등록하나요?, store-registration",
        "reserve faq: 다녀온 매장을 평가하고 싶어요, review",
        "리저브 FAQ 예약 방법, booking",
        "체험을 마친 뒤 소감이나 평가를 남기는 방법, review"
    })
    void knownFaqUsesOnlyALookupEvenWithoutAVectorService(String question, String articleId) {
        admitAdmin();
        var article = mcp.help().articles().stream().filter(item -> item.id().equals(articleId)).findFirst().orElseThrow();
        var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.sources()).containsExactly(article.source());
        assertThat(result.message()).isEqualTo(article.a());
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(reservations);
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"제 예약번호 1234 확인해주세요", "예약 취소 위약금 기준", "예약 방법? 후기는요?",
            "연락처 010-0000-0000", "답장 초안 만들어줘", "고객지원에 문의해줄래", "메시지 미리보기 켜줘"})
    void faqScopeAlsoHoldsWhenNoVectorServiceIsConfigured(String question) {
        admitAdmin();
        var inquiries = mock(AiSupportHandoffs.class);
        controller.bindInquiries(inquiries);
        var turn = new LocalAiAssistantController.Turn(id, "리저브 FAQ: " + question, true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();
        assertThat(result.message()).contains("고객지원");
        assertThat(result.sources()).isEmpty();
        assertThat(result.privateData()).isTrue();
        assertThat(result.controls()).isNull();
        assertThat(result.supportOffer()).isNull();
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(reservations, inquiries, chats, notifications);
        responses.verify();
    }

    @Test
    void missingVectorServiceDoesNotTurnPublicFaqIntoAGeneralModelRequest() {
        admitAdmin();
        controller.bindInquiries(mock(AiSupportHandoffs.class));
        var turn = new LocalAiAssistantController.Turn(id, "리저브 FAQ: 이용 소감은 어디에 남기나요?", true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).contains("지금은 공개 FAQ를 검색할 수 없어요");
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @Test
    void priorPublicFaqCanOnlyContributeAPublishedQuestionAndAnswerToTheModel() {
        var review = mcp.help().exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        var rejected = new LocalAiAssistantController.PreviousTurn("리저브 FAQ: 연락처 010-0000-0000", "고객지원에서 확인해 주세요.");
        var mismatch = new LocalAiAssistantController.PreviousTurn("리저브 FAQ: 예약 방법", review.a());
        var privateAnswer = new LocalAiAssistantController.PreviousTurn("리저브 FAQ: 후기 작성 방법", "개인 문의 원문");
        var published = new LocalAiAssistantController.PreviousTurn("리저브 FAQ: 다녀온 매장을 평가하고 싶어요", review.a() + "\n" + review.q());
        var canonical = new LocalAiAssistantController.PreviousTurn(review.q(), review.a());

        var fresh = modelInput(null);
        assertThat(modelInput(rejected)).isEqualTo(fresh);
        assertThat(modelInput(new LocalAiAssistantController.PreviousTurn("도우미 님~ 리저브 FAQ: 내 찜 보여줘", review.a())))
                .isEqualTo(fresh);
        assertThat(modelInput(new LocalAiAssistantController.PreviousTurn("AI 야! 리저브 FAQ: 기상 예보", review.a())))
                .isEqualTo(fresh);
        assertThat(modelInput(mismatch)).isEqualTo(fresh);
        assertThat(modelInput(privateAnswer)).isEqualTo(fresh);
        assertThat(modelInput(published)).isEqualTo(modelInput(canonical)).isNotEqualTo(fresh);
        assertThat(modelInput(new LocalAiAssistantController.PreviousTurn("AI야! 리저브 FAQ: 별점을 언제 남겨요?", review.a())))
                .isEqualTo(modelInput(canonical));
    }

    private Object modelInput(LocalAiAssistantController.PreviousTurn previous) {
        var turn = new LocalAiAssistantController.Turn(id, "서울 카페 추천해 줘", true, "medium", previous, null);
        return model.request(turn, false, List.of(), mcp, OpenAiStoreSearch.Reasoning.forRequest("medium")).get("input");
    }

    @ParameterizedTest
    @CsvSource({"일정 변경 문자를 한 문장 써줘, true", "한 문장으로 요약해줘, true",
            "우천으로 야외 모임을 연기하는 문자를 한 문장 써줘. 날짜는 확정 전이야., true",
            "이 한 문장을 두 문장으로 나눠줘, false", "중요한 문장 알려줘, false"})
    void respectsAnExplicitSentenceLimitWithoutConflictingLengthHints(String question, boolean single) {
        var turn = new LocalAiAssistantController.Turn(id, question, true, "low", null, null);
        var input = model.request(turn, false, List.of(), mcp, OpenAiStoreSearch.Reasoning.forRequest("low")).get("input");
        var instruction = new ObjectMapper().valueToTree(input).get(1).get("content").asText();
        if (single) assertThat(instruction).contains("한 문장만").doesNotContain("한두 문장");
        else assertThat(instruction).contains("한두 문장").doesNotContain("한 문장만");
    }

    @ParameterizedTest
    @ValueSource(strings = {"내 예약번호 42를 취소해줘", "a@example.test 후기 제출 방법", "후기 수정 방법",
            "후기를 지워도 돼요?", "환불은 언제 들어오나요?", "사장님 등록비는 얼마예요?", "내 찜 보여줘",
            "온라인 강의에서 별점을 어디서 남겨요?", "이사 비용을 어떻게 결제하나요?", "지하철 자리를 미리 잡을 수 있나요?",
            "제가 운영 중인 가게의 예약 내역을 보여줘", "제가 운영 중인 매장 등록이 승인됐나요?",
            "제가 운영하는 가게를 등록하는 방법과 제 주문 내역도 보여줘", "제가 운영하는 가게를 등록해 줘",
            "제가 운영하는 매장의 계정 정보를 확인해줘", "제가 운영하는 가게도 등록할 수 있나요? 내 예약도 알려줘",
            "저희가 운영하는 매장 등록 방법하고 고객 명단도 알려줘", "내가 운영 중인 가게 등록이랑 주문 내역",
            "후기는 어디서 작성하고 계정 정보는 어디서 보나요?",
            "결제와 리뷰 조건", "가게 입점 조건? 예약 방법?", "취소 수수료는 무조건 전액인가요?",
            "답장 작성해 줘", "대화 목록 미리보기 켜줘", "고객지원에 문의해줄래",
            "받은 메시지: 방문 일정이 달라졌어요", "내 채팅 내용에는 어떤 일정이 있나요?"})
    void explicitPrivateOrUnsupportedRequestsDoNotFallThroughToAProviderOrReservationAction(String question) {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var turn = new LocalAiAssistantController.Turn(id, "리저브 공개 FAQ: " + question, true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();
        assertThat(result.message()).contains("고객지원");
        assertThat(result.sources()).isEmpty();
        assertThat(result.privateData()).isTrue();
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(index, reservations);
        responses.verify();
    }

    @Test
    void unpreparedIndexCountsAnAbstentionWithoutEmbeddingOrGeneratingAnAnswer() {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var registry = new SimpleMeterRegistry();
        controller.bindMetrics(registry);
        var turn = new LocalAiAssistantController.Turn(id, "리저브 FAQ: 이용 소감은 어디에 남기나요?", true, "high", null, null);
        var result = controller.search(turn).getBody().getData();
        assertThat(result.sources()).isEmpty();
        assertThat(result.message()).contains("지금은 공개 FAQ를 검색할 수 없어요");
        assertThat(registry.get("reserve.ai.public_faq").tags("route", "unavailable", "result", "abstained").counter().count())
                .isEqualTo(1);
        verify(limits).reserveLookup(anyLong(), eq(id));
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verify(index, org.mockito.Mockito.never()).find(any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"너 지금 무슨 모델을 써?", "넌 어떤 모델이야?", "지금 쓰는 모델명 알려줘", "AI 모델 이름이 뭐예요?"})
    void modelQuestionGetsOnlyThePublicAnswerWithoutCallingTheProvider(String question) {
        admitAdmin();
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "high", null, null)).getBody().getData();
        assertThat(result.message()).isEqualTo("사용 중인 모델명은 확인할 수 없어요.");
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void favoriteStoresUseOnlyTheAuthenticatedMemberAndKeepMembershipPrivate() {
        Member member = Member.builder().id(41L).build();
        Store favorite = Store.builder().name("관심 가게").publicId("00000000-0000-4000-8000-000000000041").build();
        when(favorites.getRecentPublicStores(member, 5)).thenReturn(List.of(favorite));
        var result = mcp.call(member, null, LocalAiMcp.MY_FAVORITES, Map.of());
        assertThat(result.privateData()).isTrue();
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::name).containsExactly("관심 가게");
        verify(favorites).getRecentPublicStores(member, 5);
    }

    @Test
    void sendsOnlyQuestionThenUsesPublicSearchWithoutAnotherModelRequest() {
        admitAdmin();
        StoreResponse match = mock(StoreResponse.class);
        when(match.getPublicId()).thenReturn("663c0bf6-e4f5-4323-8568-fa3712d67ac6");
        when(match.getName()).thenReturn("성수 카페");
        when(stores.searchStoresPaged(new StoreService.SearchScope(null, null, "성수"), "카페", "rating", 0, 5, null, null))
                .thenReturn(new PageImpl<>(List.of(match)));
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.store").value(false))
                .andExpect(jsonPath("$.reasoning.effort").value("medium"))
                .andExpect(jsonPath("$.text.verbosity").value("medium"))
                .andExpect(jsonPath("$.max_output_tokens").value(1024))
                .andExpect(jsonPath("$.parallel_tool_calls").value(false))
                .andExpect(jsonPath("$.tools.length()").value(9))
                .andExpect(jsonPath("$.input[1].content").value(not(containsString("[[faq:"))))
                .andExpect(jsonPath("$.input[2].content").value("성수 근처 카페 찾아줘"))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"function_call","name":"search_stores",
                        "arguments":"{\\"keyword\\":\\"카페\\",\\"region\\":\\"성수\\"}"}]}
                        """, MediaType.APPLICATION_JSON));

        var result = controller.search(turn(true)).getBody().getData();

        assertThat(result.needsCondition()).isFalse();
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::name).containsExactly("성수 카페");
        responses.verify();
        verify(release).run();
    }

    @Test
    void rejectsUnknownEffortBeforeReservingAnyUsage() {
        login(true);
        var invalid = new LocalAiAssistantController.Turn(id, "성수 카페", true, "max", null, null);
        assertThatThrownBy(() -> controller.search(invalid))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        verifyNoInteractions(limits, stores, posts);
        responses.verify();
    }

    @Test
    void sharesOnlyTheStaticPublicPrefixAcrossModesQuestionsAndFaqs() throws Exception {
        admitAdmin();
        var mapper = new ObjectMapper();
        var requests = new java.util.ArrayList<com.fasterxml.jackson.databind.JsonNode>();
        String reply = """
                {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"안내했어요."}]}]}
                """;
        for (int i = 0; i < 2; i++) {
            responses.expect(requestTo("https://api.openai.com/v1/responses"))
                    .andExpect(request -> requests.add(mapper.readTree(((org.springframework.mock.http.client.MockClientHttpRequest) request).getBodyAsString())))
                    .andRespond(withSuccess(reply, MediaType.APPLICATION_JSON));
        }
        var selected = UUID.randomUUID().toString();
        var current = UUID.randomUUID().toString();
        var other = UUID.randomUUID().toString();
        var prior = new LocalAiAssistantController.PreviousTurn("수원 공방을 찾아줘", "가 · " + selected + "\n나 · " + current + "\n다 · " + other);
        var context = new LocalAiSearchContext(selected, "공방", "수원", "2099-04-08", 3, "14:00");
        controller.search(new LocalAiAssistantController.Turn(id, "안녕하세요!", true, "low", prior, current, context));
        controller.search(new LocalAiAssistantController.Turn(id, "이 가게 환불 조건은 어떻게 돼?", true, "high", prior, current, context));

        var hello = requests.getFirst();
        var followup = requests.getLast();
        for (var request : requests) {
            var first = request.path("input").get(0);
            assertThat(first.path("role").asText()).isEqualTo("developer");
            assertThat(first.path("content").get(0).path("type").asText()).isEqualTo("input_text");
            assertThat(first.findValue("prompt_cache_breakpoint")).isEqualTo(mapper.readTree("{\"mode\":\"explicit\"}"));
            assertThat(request.findValues("prompt_cache_breakpoint")).hasSize(1);
            assertThat(request.path("prompt_cache_options")).isEqualTo(mapper.readTree("{\"mode\":\"explicit\"}"));
            assertThat(request.has("prompt_cache_key") || request.has("instructions") || request.has("previous_response_id")).isFalse();
            assertThat(request.path("store").asBoolean()).isFalse();
        }
        assertThat(hello.path("input").get(0).toString()).isEqualTo(followup.path("input").get(0).toString());
        assertThat(hello.path("tools").toString()).isEqualTo(followup.path("tools").toString());
        assertThat(hello.path("tools").findValuesAsText("name")).isSorted();
        assertThat(hello.path("input").size()).isEqualTo(3);
        assertThat(hello.path("input").toString()).doesNotContain("수원", "2099-", selected, current, other, "[[faq:cancel]]");
        assertThat(followup.path("input").get(0).toString()).doesNotContain("수원", selected, "[[faq:cancel]]", ServiceTime.today().toString());
        assertThat(followup.path("input").get(1).path("content").asText()).contains(ServiceTime.today().toString(), "[[faq:cancel]]");
        assertThat(followup.path("input").get(3).path("content").asText()).isEqualTo("가 · @selected\n나 · @current\n다 · " + other);
        assertThat(followup.path("input").get(4).path("role").asText()).isEqualTo("user");
        assertThat(followup.path("input").get(4).path("content").asText()).contains("수원", "@selected");
        assertThat(followup.path("input").get(5).path("content").asText()).isEqualTo("이 가게 환불 조건은 어떻게 돼?");
        assertThat(followup.toString()).doesNotContain(selected, current);
        responses.verify();
    }

    @Test
    void acceptsBothConsentFieldNamesAndRejectsAbsentOrFalseConsentBeforeAdmission() throws Exception {
        var mapper = new ObjectMapper();
        var json = mapper.createObjectNode().put("requestId", id.toString()).put("question", "질문");
        login(true);
        for (String field : List.of("shareWithAi", "shareWithOpenAi")) {
            var yes = mapper.treeToValue(json.deepCopy().put(field, true), LocalAiAssistantController.Turn.class);
            assertThat(yes.shareWithAi()).isTrue();
            assertThat(mapper.valueToTree(yes).has("shareWithOpenAi")).isFalse();
            var no = mapper.treeToValue(json.deepCopy().put(field, false), LocalAiAssistantController.Turn.class);
            assertThatThrownBy(() -> controller.search(no)).isInstanceOfSatisfying(BusinessException.class,
                    failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        var missing = mapper.treeToValue(json, LocalAiAssistantController.Turn.class);
        assertThatThrownBy(() -> controller.search(missing)).isInstanceOf(BusinessException.class);
        verifyNoInteractions(limits, stores, posts, reservations);
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({"low,gpt-6-luna,none,512,한두 문장", "medium,gpt-6.1-terra,medium,1024,다음 행동을 덧붙이세요",
            "high,gpt-6-luna,high,2048,조건별 차이"})
    void boundsSelectedEffortAndNeverRetriesAnIncompleteCall(String effort, String model, String modelEffort, int cap, String style) {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(jsonPath("$.model").value(model))
                .andExpect(jsonPath("$.service_tier").value("default"))
                .andExpect(jsonPath("$.store").value(false))
                .andExpect(jsonPath("$.reasoning.effort").value(modelEffort))
                .andExpect(jsonPath("$.text.verbosity").value(effort))
                .andExpect(jsonPath("$.input[1].content").value(containsString(style)))
                .andExpect(jsonPath("$.max_output_tokens").value(cap))
                .andRespond(withSuccess("""
                        {"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},
                         "output":[{"type":"function_call","name":"search_stores","arguments":"{}"}]}
                        """, MediaType.APPLICATION_JSON));
        var turn = new LocalAiAssistantController.Turn(id, "성수 카페", true, effort, null, null);
        assertThatThrownBy(() -> controller.search(turn))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT));
        verifyNoInteractions(stores, posts);
        verify(release).run();
        responses.verify();
    }

    @Test
    void enablesDeepTerraInTheExplicitLocalConfiguration() {
        var enabled = new OpenAiStoreSearch(new ObjectMapper(), client, "sk-proj-local-test", true);
        for (var entry : List.of(Map.entry("low", "gpt-6-luna"), Map.entry("medium", "gpt-6.1-terra"), Map.entry("high", "gpt-6.1-terra"))) {
            var preset = OpenAiStoreSearch.Reasoning.forRequest(entry.getKey());
            boolean terra = "high".equals(entry.getKey());
            responses.expect(requestTo("https://api.openai.com/v1/responses"))
                    .andExpect(jsonPath("$.model").value(entry.getValue()))
                    .andExpect(jsonPath("$.reasoning.effort").value(terra ? "xhigh" : preset.effort()))
                    .andExpect(jsonPath("$.max_output_tokens").value(terra ? 3072 : preset.maxOutputTokens()))
                    .andRespond(withSuccess("""
                            {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"안녕하세요!"}]}]}
                            """, MediaType.APPLICATION_JSON));
        }
        for (String effort : List.of("low", "medium", "high")) {
            var turn = new LocalAiAssistantController.Turn(id, "안녕하세요", true, effort, null, null);
            assertThat(enabled.respond(turn, false, List.of(), mcp, OpenAiStoreSearch.Reasoning.forRequest(effort)).text()).isEqualTo("안녕하세요!");
        }
        responses.verify();
    }

    @Test
    void blocksOtherMembersAndRequiresExplicitConsentBeforeAdmission() {
        login(false);
        assertThatThrownBy(() -> controller.search(turn(true)))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        login(true);
        assertThatThrownBy(() -> controller.search(turn(false)))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        verifyNoInteractions(limits, stores);
        responses.verify();
    }

    @Test
    void missingRedisAndExpiredGrantBlockBeforeCallingTheModel() {
        login(true);
        var unavailable = new LocalAiAssistantController(mcp, new LocalAiTurnLimits(null, Instant.EPOCH), model);

        assertThat(unavailable.status().getBody().getData()).isEqualTo(new LocalAiAssistantController.Status(false, null, null));
        assertThatThrownBy(() -> unavailable.search(turn(true))).isInstanceOf(BusinessException.class);
        verifyNoInteractions(stores);
        responses.verify();
    }

    @Test
    void showsTheConfiguredProviderOnlyToAnAdminWithAnAvailableAssistant() {
        when(limits.configured()).thenReturn(true);
        when(limits.providerAvailable()).thenReturn(true);
        login(false);
        assertThatThrownBy(controller::status).isInstanceOfSatisfying(BusinessException.class,
                failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        login(true);
        assertThat(controller.status().getBody().getData()).isEqualTo(new LocalAiAssistantController.Status(true, "OpenAI", null));
        responses.verify();
    }

    @Test
    void countsProviderTotalsOnceInDisjointBucketsWithoutStoringConversationIdentifiers() {
        admitAdmin();
        var registry = new SimpleMeterRegistry();
        try {
            controller.bindMetrics(registry);
            responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                    {"status":"completed","usage":{"input_tokens":1000,"input_tokens_details":{"cached_tokens":70,"cache_write_tokens":24},
                    "output_tokens":200,"output_tokens_details":{"reasoning_tokens":91}},"output":[{"type":"message","role":"assistant",
                    "content":[{"type":"output_text","text":"안녕하세요!"}]}]}
                    """, MediaType.APPLICATION_JSON));
            controller.search(new LocalAiAssistantController.Turn(id, "안녕?", true, "low", null, null));
            assertThat(registry.get("reserve.ai.tokens").tag("kind", "input_regular").counter().count()).isEqualTo(906);
            assertThat(registry.get("reserve.ai.tokens").tag("kind", "input_cache_read").counter().count()).isEqualTo(70);
            assertThat(registry.get("reserve.ai.tokens").tag("kind", "input_cache_write").counter().count()).isEqualTo(24);
            assertThat(registry.get("reserve.ai.tokens").tag("kind", "output_other").counter().count()).isEqualTo(109);
            assertThat(registry.get("reserve.ai.tokens").tag("kind", "output_reasoning").counter().count()).isEqualTo(91);
            assertThat(registry.get("reserve.ai.cache.responses").tag("result", "hit").counter().count()).isOne();
            assertThat(controller.status().getBody().getData().cache()).isEqualTo(new LocalAiMetrics.CacheUsage(1, 0, 1000, 70, 24L));
            login(false);
            assertThatThrownBy(controller::status).isInstanceOfSatisfying(BusinessException.class,
                    failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
            assertThat(registry.getMeters()).allSatisfy(meter -> {
                assertThat(meter.getId().getTags()).hasSize(1);
                assertThat(meter.getId().toString()).doesNotContain(id.toString(), "안녕", "sk-proj");
            });
            responses.verify();
        } finally {
            registry.close();
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {402, 429})
    void stopsAtCreditExhaustionWithoutRetryOrLookingUpStores(int status) {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withStatus(HttpStatus.valueOf(status)).contentType(MediaType.APPLICATION_JSON)
                        .body("{\"error\":{\"code\":\"credit_balance_exhausted\"}}"));

        assertThatThrownBy(() -> controller.search(turn(true)))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

        verify(limits).stopForCredits();
        verify(release).run();
        verifyNoInteractions(stores);
        responses.verify();
    }

    @Test
    void rejectsToolCallsWithUnexpectedArguments() {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"function_call","name":"search_stores",
                        "arguments":"{\\"keyword\\":\\"카페\\",\\"memberId\\":123}"}]}
                        """, MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> controller.search(turn(true))).isInstanceOf(BusinessException.class);
        verifyNoInteractions(stores);
        verify(release).run();
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({"안녕?,반가워요! 오늘은 어디에 가고 싶으세요?,output_text,text",
            "너가 사용할 수 있는 mcp는 뭐가 있어?,가게를 찾거나 공개 글과 혜택을 찾아볼 수 있어요.,output_text,text",
            "이 화면을 바로 닫아줘,현재 화면을 직접 닫을 수 없어요.,refusal,refusal"})
    void returnsTheModelsOwnWordsWithTheActualToolCatalogAndNoLookup(String question, String answer, String type, String field) {
        admitAdmin();
        assertThat(mcp.modelTools()).extracting(io.modelcontextprotocol.spec.McpSchema.Tool::name)
                .containsExactlyInAnyOrder("search_stores", "search_available_stores", "search_public_posts", "get_store_availability", "list_my_reservations", "list_my_favorite_stores", "get_store_details", "search_help");
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(jsonPath("$.tools.length()").value(9)).andExpect(jsonPath("$.input[2].content").value(question))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"reasoning","summary":[{"text":"internal"}]},
                         {"type":"message","role":"assistant","content":[{"type":"%s","%s":"%s"}]}]}
                        """.formatted(type, field, answer), MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(result.message()).isEqualTo(answer);
        assertThat(result.needsCondition()).isFalse();
        assertThat(result.stores()).isEmpty();
        verifyNoInteractions(stores, posts);
        verify(release).run();
        responses.verify();
    }

    @Test
    void preservesTheModelsSearchIntroductionAlongsideVerifiedPublicMatches() {
        admitAdmin();
        String publicId = UUID.randomUUID().toString();
        var item = new SearchResponse.Item(11L, "BENEFIT", "RESERVE 홍보 글", "매장 소식", "/benefits/" + publicId, publicId);
        when(posts.publicSearch(any(), eq(5), any(SearchFilter.class))).thenAnswer(call -> {
            String term = call.getArgument(0);
            String scope = call.<SearchFilter>getArgument(2).scope();
            assertThat(scope).isEqualTo("benefits");
            var items = term.equals("RESERVE") ? List.of(item) : List.<SearchResponse.Item>of();
            return new SearchResponse(term, List.of(new SearchResponse.Group(scope, scope, items, null, false)));
        });
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"리저브의 홍보 소식을 살펴볼게요."}]},
                 {"type":"function_call","name":"search_public_posts","arguments":"{\\"keyword\\":\\"리저브\\",\\"scope\\":\\"promotions\\"}"}]}
                """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "리저브 홍보 게시글 보여줘", true, "medium", null, null)).getBody().getData();
        assertThat(result.posts()).extracting(LocalAiAssistantController.PostMatch::publicId).containsExactly(publicId);
        assertThat(result.message()).startsWith("리저브의 홍보 소식을 살펴볼게요.").contains("1개");
        assertThat(result.stores()).isEmpty();
        verifyNoInteractions(stores);
        verify(release).run();
        responses.verify();
    }

    @Test
    void doesNotReplaceAnEmptyModelResponseWithAnInventedReply() {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[{"type":"reasoning","summary":[]}]}
                """, MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> controller.search(turn(true))).isInstanceOf(BusinessException.class);
        verifyNoInteractions(stores, posts);
        verify(release).run();
        responses.verify();
    }

    @Test
    void modelSelectedFeedSearchUsesOnlyTheNamedPublicScope() {
        admitAdmin();
        var scope = new SearchFilter("feed", null, null, null);
        when(posts.publicSearch("카페", 5, scope)).thenReturn(new SearchResponse("카페",
                List.of(new SearchResponse.Group("feed", "공개 피드", List.of(), null, false))));
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[{"type":"function_call","name":"search_public_posts",
                "arguments":"{\\"keyword\\":\\"카페\\",\\"scope\\":\\"feed\\"}"}]}
                """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "요즘 피드에서 카페 얘기가 있어?", true, "low", null, null)).getBody().getData();
        assertThat(result.message()).contains("공개 피드 글", "찾지 못했어요");
        verify(posts).publicSearch("카페", 5, scope);
        verifyNoInteractions(stores);
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({"make_reservation", "get_my_unread", "read_device_settings", "prepare_preference_change", "choose_reply_conversation"})
    void blocksUnregisteredToolsAndInternalMemberToolsFromTheProvider(String name) {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[{"type":"function_call","name":"%s","arguments":"{}"}]}
                """.formatted(name), MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> controller.search(turn(true))).isInstanceOf(BusinessException.class);
        verifyNoInteractions(stores, posts, chats, notifications, reservations);
        verify(release).run();
        responses.verify();
    }

    @Test
    void sendsOneBoundedPreviousExchangeAndTheCurrentQuestionWithFixedRoles() {
        admitAdmin();
        var previous = new LocalAiAssistantController.PreviousTurn("무슨 도구가 있어?", "예약 가능 시간을 볼 수 있어요.");
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(jsonPath("$.input.length()").value(5))
                .andExpect(jsonPath("$.input[2].role").value("user")).andExpect(jsonPath("$.input[2].content").value(previous.question()))
                .andExpect(jsonPath("$.input[3].role").value("assistant")).andExpect(jsonPath("$.input[3].content").value(previous.answer()))
                .andExpect(jsonPath("$.input[4].role").value("user")).andExpect(jsonPath("$.input[4].content").value("좀 더 자세히 알려줘"))
                .andExpect(jsonPath("$.store").value(false))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"가게와 날짜를 알려주시면 시간을 확인해요."}]}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "좀 더 자세히 알려줘", true, "low", previous, null)).getBody().getData();
        assertThat(result.message()).contains("가게와 날짜");
        responses.verify();
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var oversized = new LocalAiAssistantController.PreviousTurn("가".repeat(501), "나".repeat(801));
            var turn = new LocalAiAssistantController.Turn(id, "질문", true, "low", oversized, null);
            assertThat(factory.getValidator().validate(turn)).extracting(v -> v.getPropertyPath().toString())
                    .containsExactlyInAnyOrder("previous.question", "previous.answer");
        }
    }

    @Test
    void returnsOnlyTheCurrentMembersReservationSummaryToTheApp() {
        admitAdmin();
        var member = (Member) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        var date = ServiceTime.today().plusDays(1);
        var reservation = ReservationResponse.builder().storeName("테스트 공방").reservationDate(date).reservationTime(LocalTime.NOON)
                .status("CONFIRMED").reservationCode("private-code").specialRequest("private-note").memberEmail("demo@example.invalid").build();
        when(reservations.getMyReservations(member, 0, 5, null, null, "recent")).thenReturn(new PageImpl<>(List.of(reservation)));
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"function_call","name":"list_my_reservations","arguments":"{}"}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "내 예약 보여줘", true, "low", null, null)).getBody().getData();
        assertThat(result.reservations()).containsExactly(new LocalAiAssistantController.ReservationSummary("테스트 공방", date.toString(), "12:00", "CONFIRMED"));
        assertThat(new ObjectMapper().valueToTree(result).toString()).doesNotContain("private-code", "private-note", "demo@example.invalid");
        assertThatThrownBy(() -> mcp.call(member, null, LocalAiMcp.MY_RESERVATIONS, Map.of("memberId", 99))).isInstanceOf(BusinessException.class);
        verify(reservations).getMyReservations(member, 0, 5, null, null, "recent");
        responses.verify();
    }

    @Test
    void filtersThePublicStoresActualTimesByGuestCountAndStartTime() {
        var member = mock(Member.class);
        var date = ServiceTime.today().plusDays(1);
        var store = StoreResponse.builder().id(12L).publicId(id.toString()).name("공방").bookingType("SLOT").reservationEnabled(true).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(12L, date)).thenReturn(List.of(new SlotAvailabilityResponse("09:00", true),
                new SlotAvailabilityResponse("14:00", true, 1), new SlotAvailabilityResponse("15:00", false, 0),
                new SlotAvailabilityResponse("16:00", true, 2), new SlotAvailabilityResponse("17:00", true)));
        var result = mcp.call(member, null, LocalAiMcp.AVAILABILITY, Map.of("store", id.toString(), "date", date.toString(), "guests", 2, "fromTime", "12:00"));
        assertThat(result.message()).contains("16:00, 17:00").doesNotContain("09:00", "14:00", "15:00");
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(id.toString());
    }

    @Test
    void asksWhichPublicStoreBeforeLookingUpAvailability() {
        var member = mock(Member.class);
        var one = StoreResponse.builder().name("공방").address("서울").build();
        var two = StoreResponse.builder().name("공방").address("부산").build();
        when(stores.searchStoresPaged("공방", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(one, two)));
        var result = mcp.call(member, null, LocalAiMcp.AVAILABILITY, Map.of("store", "공방", "date", ServiceTime.today().toString(), "guests", 1, "fromTime", "12:00"));
        assertThat(result.needsCondition()).isTrue();
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::address).containsExactly("서울", "부산");
        verifyNoInteractions(reservations);
    }

    @Test
    void acceptsOmittedPreferencesAndShowsDayBookingsWithoutAnArtificialTime() {
        var date = ServiceTime.today().plusDays(1);
        var store = StoreResponse.builder().id(14L).publicId(id.toString()).name("일일 공간").bookingType("DAY").build();
        when(stores.searchStoresPaged("일일 공간", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(store)));
        when(reservations.getAvailability(14L, date)).thenReturn(List.of(new SlotAvailabilityResponse("00:00", true)));
        var args = new HashMap<String, Object>();
        args.put("store", "일일 공간");
        args.put("date", date.toString());
        args.put("guests", null);
        args.put("fromTime", null);
        var result = mcp.call(mock(Member.class), null, LocalAiMcp.AVAILABILITY, args);
        assertThat(result.message()).contains("이 날짜에 예약할 수 있어요").doesNotContain("00:00");
    }

    @Test
    void groundsAFollowupInThePublishedFaqAndLinksOnlyToTheSourceThatWasSent() {
        admitAdmin();
        var previous = new LocalAiAssistantController.PreviousTurn("리뷰 작성 방법을 알려줘", "방문 후 작성할 수 있어요.");
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(jsonPath("$.input[1].content").value(containsString("방문 후 이용 완료 상태가 되면 리뷰를 작성할 수 있어요.")))
                .andExpect(jsonPath("$.input[1].content").value(not(containsString("[[faq:cancel]]"))))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"message","role":"assistant","content":[
                         {"type":"output_text","text":"먼저 이용을 완료한 뒤 내 예약에서 리뷰를 작성해요. [[faq:review]]"}]}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "그걸 조금 더 자세히 알려줘", true, "high", previous, null)).getBody().getData();
        assertThat(result.message()).isEqualTo(mcp.help().lookup("review").message());
        assertThat(result.sources()).containsExactly(new LocalAiAssistantController.HelpSource("리뷰는 언제 작성할 수 있나요?", PublicHelp.SOURCE));
        verifyNoInteractions(stores, posts, reservations);
        responses.verify();
    }

    @Test
    void distinguishesOwnerRegistrationFromCustomerSuggestionsAndVerifiesTheCorrectedQuestion() {
        var help = mcp.help();
        var owner = help.lookup("store-registration");
        var customer = help.lookup("missing-store");
        assertThat(owner.message()).contains("사업자 인증", "새 가게 등록하기");
        assertThat(customer.sources()).doesNotContainAnyElementsOf(owner.sources());
        assertThat(help.exactAnswer("가게 입점", null).orElseThrow().message()).contains("등록", "요청", "?");
        assertThat(help.exactArticle("가게 입점 제안")).get().extracting(PublicHelp.Article::id).isEqualTo("missing-store");
        assertThat(help.forQuestion("가게 등록하는법 좀 상세하게 알려줘", null))
                .extracting(PublicHelp.Article::id).containsExactly("store-registration");
        var previous = new LocalAiAssistantController.PreviousTurn("가게 등록하는 법", owner.message());
        assertThat(help.exactAnswer("이 가게 주차 비용은 얼마예요?", previous)).isEmpty();
        assertThat(help.exactAnswer("입점 요청 말고 내 가게 등록", previous)).get()
                .extracting(LocalAiAssistantController.TurnResult::sources).isEqualTo(owner.sources());
        assertThat(help.forQuestion("가게 등록 말고 입점 요청", previous)).extracting(PublicHelp.Article::source)
                .containsExactlyElementsOf(customer.sources());
        assertThat(help.exactAnswer("가게 등록 수수료라는 말의 뜻을 일상 예시로 설명해줘", previous)).isEmpty();
        assertThat(help.exactAnswer("입점이요", previous)).isEmpty();
        assertThat(PublicFaqQuery.parse("리저브 이용안내에서 현장 QR 접수 방법 알려줘", help)).isEmpty();
        assertThat(help.forQuestion("리뷰 규정 말고 방문 전 연락 부탁 문구를 써줘", null)).isEmpty();
    }

    @Test
    void declinesMissingOrUnretrievedCitationsWithoutSubstitutingTheNearestTopic() {
        var evidence = mcp.help().forQuestion("리뷰는 언제 작성할 수 있나요?", null);
        for (String unverified : List.of("지금 바로 작성할 수 있어요.", "내일부터 작성해요. [[faq:payment]]", "[[faq:review]]")) {
            var result = PublicHelp.answer(unverified, evidence);
            assertThat(result.message()).contains("확인할 수 없어요");
            assertThat(result.sources()).isEmpty();
        }
        assertThat(PublicHelp.answer("무조건 무료예요. [[faq:made-up]]", List.of()).sources()).isEmpty();
        assertThat(mcp.help().forQuestion("성수 카페 열어줘", null)).isEmpty();
        assertThat(mcp.help().forQuestion("성수 카페 리뷰 알려줘", null)).isEmpty();
        assertThat(mcp.help().forQuestion("내 예약이 확정됐는지 알려줘", null)).isEmpty();
    }

    @Test
    void neverPublishesAModelWrittenPaymentOrRefundGuaranteeEvenWhenItsCitationExists() {
        for (String topic : List.of("결제", "환불")) {
            var evidence = mcp.help().forQuestion(topic + " 조건이 어떻게 돼?", null);
            assertThat(evidence).hasSize(1);
            var article = evidence.getFirst();
            var result = PublicHelp.answer("항상 전액을 돌려드려요. [[faq:" + article.id() + "]]", evidence);
            assertThat(result.message()).isEqualTo(article.a());
            assertThat(result.sources()).containsExactly(article.source());
        }
    }

    @Test
    void validatesPublicPassagesAndUsesOnlyTheModelsGeneralAnswerForConceptualQuestions() {
        var dialogue = mcp.dialogue;
        var formats = new ObjectMapper().valueToTree(dialogue.responseTool().inputSchema()).at("/properties/reply/anyOf");
        var sourceChoices = formats.findValues("items");
        assertThat(sourceChoices).hasSize(2).allSatisfy(items ->
                assertThat(items.path("enum")).contains(new com.fasterxml.jackson.databind.node.TextNode("common.account.1")));
        String question = "피드 댓글 사진 개수와 월 무료 용량은?";
        var partial = dialogue.answer(question, Map.of("kind", "partial", "passages", List.of("user.feed.3"),
                "answeredPart", "사진 개수", "missingPart", "월 무료 용량", "text", ""));
        assertThat(partial.message()).contains("최대 6장", "‘월 무료 용량’", "확인할 수 없어요");
        assertThat(partial.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/user#feed");
        var badId = dialogue.answer(question, Map.of("kind", "supported", "passages", List.of("user.feed.3", "made-up"), "text", "100GB"));
        assertThat(badId.message()).contains("모르겠어요").doesNotContain("100GB");
        assertThat(badId.sources()).isEmpty();
        var unknown = dialogue.answer(question, Map.of("kind", "unknown", "passages", List.of(), "missingPart", "누구나 100GB를 받아요", "text", ""));
        assertThat(unknown.message()).doesNotContain("100GB").contains("모르겠어요");
        var adjacent = dialogue.answer("사진은 매달 몇 GB까지 돼요?", Map.of("kind", "partial",
                "passages", List.of("user.feed.3"), "answeredPart", "첨부 개수", "missingPart", "몇 GB까지", "text", ""));
        assertThat(adjacent.sources()).isEmpty();
        assertThat(adjacent.message()).contains("확인할 수 없어요").doesNotContain("6장");
        var math = dialogue.answer("환불액 계산식은?", Map.of("kind", "general", "text", "결제액에 환불 비율을 곱해요."));
        assertThat(math.message()).isEqualTo("결제액에 환불 비율을 곱해요.");
        assertThat(math.sources()).isEmpty();
    }

    @Test
    void groundsPermissionFollowupsWithoutBorrowingThePreviousSourceForUnknownExceptions() {
        var previous = new LocalAiAssistantController.PreviousTurn("가게 등록하는 법", "마이페이지에서 사업자 인증을 신청해요.");
        assertThat(PublicHelp.requiresVerification("그럼 안 받아도 되나요?", previous, List.of())).isTrue();
        assertThat(PublicHelp.requiresVerification("다른 질문인데 대관이라는 단어 뜻을 설명해줘", previous, List.of())).isFalse();

        var answered = mcp.dialogue.answer("심사를 통과하기 전에도 유료가 아닌 모임방을 등록할 수 있어요?",
                Map.of("kind", "supported", "passages", List.of("store-registration", "business.register.1")));
        assertThat(answered.message()).contains("무료 공간 한 곳", "예약금 없이 자동 승인", "사업자 인증")
                .doesNotContain("새로 등록할 수 없어요");
        assertThat(answered.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#register");

        var unknown = mcp.dialogue.answer("심사에서 반려돼도 별도 서류를 제출하면 처리 기간은 며칠이에요?",
                Map.of("kind", "unknown", "missingPart", "심사에서 반려돼도", "passages", List.of("business.register.1")));
        assertThat(unknown.message()).contains("모르겠어요").doesNotContain("‘심사에서 반려돼도’");
        assertThat(unknown.sources()).isEmpty();
    }

    @Test
    void distinguishesFreeSpacesFromBusinessRegistrationWhileApprovalIsPending() {
        String pending = "사업자 승인이 대기 중인데";
        String action = "예약금 없는 공유 공간도 먼저 게시할 수 있을까요?";
        String question = pending + " " + action;
        var answer = mcp.dialogue.answer(question, Map.of("kind", "supported", "passages", List.of("business.register.1")));
        assertThat(answer.message()).contains("승인을 기다리는 동안에도", "인증이 거절된 뒤에도", "약관에 동의", "등록한 가게나 공간이 없는",
                "내 공간 관리", "무료 공간 한 곳", "예약금 없이 자동 승인", "사업자 가게를 등록할 수 없어요");
        assertThat(answer.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#register");

        var invalid = mcp.dialogue.answer(question, Map.of("kind", "partial", "answeredPart", action,
                "missingPart", pending, "passages", List.of("business.register.1", "business.register.3")));
        assertThat(invalid.sources()).isEmpty();
        assertThat(invalid.message()).contains("모르겠어요").doesNotContain(pending);
    }

    @Test
    void citesRegistrationInstructionsButDoesNotPromiseAReviewDeadline() {
        var approved = mcp.dialogue.answer("인증 승인이 끝났다면 앱 어디에서 처음 올려요?",
                Map.of("kind", "supported", "passages", List.of("store-registration")));
        assertThat(approved.message()).contains("마이페이지 → 내 정보 수정 → 사업자", "내 가게 → 새 가게 등록하기");
        assertThat(approved.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#register");

        String question = "기존 사업자 인증으로 등록을 시작할 메뉴와 새 가게 등록 검토가 보장되는 시간 모두 알려줘.";
        for (var passages : List.of(List.of("store-registration"), List.of("store-registration", "business.register.2"))) {
            var answer = mcp.dialogue.answer(question, Map.of("kind", "partial", "answeredPart", "등록을 시작할 메뉴",
                    "missingPart", "새 가게 등록 검토가 보장되는 시간", "passages", passages));
            assertThat(answer.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#register");
            assertThat(answer.message()).containsOnlyOnce("내 가게 → 새 가게 등록하기")
                    .contains("새 가게 등록 검토가 보장되는 시간", "확인할 수 없어요");
        }
    }

    @Test
    void keepsTheGuestsVisitQrSeparateUnlessTheStaffProcedureIsAlsoRequested() {
        var reply = Map.of("kind", "supported", "passages", List.of("business.qr.2", "user.qr.1"));
        var guest = mcp.dialogue.answer("예약 확정을 받은 손님이 카메라로 직접 가게 QR을 찍는 거예요?", reply);
        assertThat(guest.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/user#qr");
        assertThat(guest.message()).contains("내 예약", "직원").doesNotContain("파트너 패널");

        var both = mcp.dialogue.answer("예약 확정 후 손님이 보여줄 QR과 직원이 스캔하는 절차를 알려줘.", reply);
        assertThat(both.sources()).extracting(LocalAiAssistantController.HelpSource::path)
                .containsExactlyInAnyOrder("/guide/business#qr", "/guide/user#qr");
        assertThat(both.message()).contains("내 예약", "파트너 패널");
    }

    @Test
    void keepsTheDraftPathWhenPhotoRecoveryPricingIsNotPublished() {
        String known = "RESERVE 가게 등록 초안을 어디에서 다시 열어요?";
        String missing = "사진 복구 비용은 얼마예요?";
        var result = mcp.dialogue.answer(known + " 그리고 " + missing, Map.of("kind", "partial",
                "answeredPart", known, "missingPart", missing, "passages", List.of("business.draft.1")));
        assertThat(result.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#draft");
        assertThat(result.message()).contains("임시보관함", "가게 등록·수정", "사진 복구 비용", "확인할 수 없어요")
                .doesNotContain("무료로 복구", "복구 비용은 0원");
    }

    @Test
    void citesTheRequestedPartAndRejectsAPremiseEvenWhenTheModelQuotesItVerbatim() {
        String premise = "현장 접수 QR을 손님에게 이미 보여줬어요";
        String unverified = "안내물 인쇄에 요구되는 용지 두께는 얼마죠?";
        var wrong = Map.of("kind", "partial", "passages", List.of("business.qr.1"), "answeredPart", premise, "missingPart", unverified);
        var declined = mcp.dialogue.answer(premise + ". " + unverified, wrong);
        assertThat(declined.message()).contains("용지 두께", "확인할 수 없어요").doesNotContain("도착한 손님");
        assertThat(declined.sources()).isEmpty();

        String asked = "점주가 현장 접수 QR을 어디서 열어요?";
        var valid = mcp.dialogue.answer(asked + " 그리고 " + unverified,
                Map.of("kind", "partial", "passages", List.of("business.qr.1"), "answeredPart", asked, "missingPart", unverified));
        assertThat(valid.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#qr");
        assertThat(valid.message()).contains("웨이팅 화면", "용지 두께", "확인할 수 없어요");

        String request = "어느 메뉴에서 접수하면 되고";
        String missing = "신청 뒤에 인쇄 비용이 얼마인지";
        var coordinated = mcp.dialogue.answer("점주는 " + request + ", QR을 안내할 때 " + missing + " 알고 싶어요.",
                Map.of("kind", "partial", "passages", List.of("business.qr.1"), "answeredPart", request, "missingPart", missing));
        assertThat(coordinated.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#qr");
        assertThat(coordinated.message()).contains("웨이팅 화면", "인쇄 비용", "확인할 수 없어요");
        assertThat(PublicQuestionScope.requestsBoth("어느 화면인지 이미 알고 있고, 현장 용지 비용이 얼마인지 알고 싶어요.",
                "어느 화면인지 이미 알고 있고", "현장 용지 비용이 얼마인지")).isFalse();
        assertThat(PublicQuestionScope.requestsBoth("게시글을 고치는 화면이 어디인지 헷갈려요. 변경 가능 횟수는 얼마나 되는지도요.",
                "게시글을 고치는 화면이 어디인지", "변경 가능 횟수는 얼마나 되는지도요.")).isTrue();
        assertThat(PublicQuestionScope.requestsBoth("유효 기간이 있나요? 손님으로 방문할 때 체크인 QR 여는 방법도 다시 좀…",
                "체크인 QR 여는 방법", "유효 기간이 있나요?")).isTrue();
        assertThat(PublicQuestionScope.requestsBoth("예약을 확인하는 화면이 어디인지 알아요. 출력 수수료가 얼마인지도요.",
                "예약을 확인하는 화면이 어디인지", "출력 수수료가 얼마인지도요.")).isFalse();

        var listed = mcp.dialogue.answer("두 가지를 각각 알려줘요. 점주가 현장 접수 QR을 어디서 여는지 알려주고, 용지 두께가 얼마인지도 알려줘요.",
                Map.of("kind", "partial", "passages", List.of("business.qr.1", "business.waiting.1"),
                        "answeredPart", "현장 접수 QR을 어디서 여는지", "missingPart", "용지 두께가 얼마인지"));
        assertThat(listed.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#qr");
        assertThat(listed.message()).contains("웨이팅 화면", "용지 두께");

        var missingRank = mcp.dialogue.answer("광고를 신청할 줄은 알아요. 신청하면 보장되는 순위가 몇 위예요?",
                Map.of("kind", "supported", "passages", List.of("business.promotion.1")));
        assertThat(missingRank.sources()).isEmpty();
        assertThat(missingRank.message()).contains("모르겠어요");
        var suppliedLimit = mcp.dialogue.answer("여기 댓글에 사진은 몇 장까지 붙일 수 있어요?",
                Map.of("kind", "supported", "passages", List.of("user.feed.3")));
        assertThat(suppliedLimit.message()).contains("최대 6장");
        assertThat(suppliedLimit.sources()).hasSize(1);
        var premiseOnly = mcp.dialogue.answer("광고의 순위가 몇 위인지 이미 알아요. 대기 중인 손님은 어디서 호출해요?",
                Map.of("kind", "supported", "passages", List.of("business.waiting.1")));
        assertThat(premiseOnly.sources()).extracting(LocalAiAssistantController.HelpSource::path).containsExactly("/guide/business#waiting");
    }

    @Test
    void publishesTheServerCalculationAndDiscardsTheProvidersDraftNumber() {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[
                  {"type":"message","role":"assistant","content":[{"type":"output_text","text":"답은 4,000원이에요."}]},
                  {"type":"function_call","name":"calculate","arguments":"{\\"calculation\\":{\\"kind\\":\\"expression\\",\\"expression\\":\\"53200 * 12.5%\\"},\\"unit\\":\\"원\\",\\"places\\":0,\\"rounding\\":\\"nearest\\",\\"showWork\\":false}"}
                ]}
                """, MediaType.APPLICATION_JSON));
        var turn = new LocalAiAssistantController.Turn(id, "53,200원의 12.5%는 얼마예요?", true, "low", null, null);
        var result = controller.search(turn).getBody().getData();
        assertThat(result.message()).isEqualTo("6,650원");
        assertThat(result.sources()).isEmpty();
        verify(limits).reserveProvider(anyLong(), eq(id));
        responses.verify();
    }

    @Test
    void searchHelpReturnsThePublishedTextWithoutASecondModelCallOrModelWrittenPolicies() {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"모든 가게가 즉시 확정해요."}]},
                         {"type":"function_call","name":"answer_question","arguments":"{\\"reply\\":{\\"kind\\":\\"supported\\",\\"passages\\":[\\"confirmation\\"]}}"}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "예약 확정에 관한 도움말", true, "medium", null, null)).getBody().getData();
        assertThat(result.message()).startsWith("가게의 자동 승인 설정과 운영 상황에 따라 달라요.");
        assertThat(result.sources()).containsExactly(new LocalAiAssistantController.HelpSource("예약 확정은 얼마나 걸리나요?", PublicHelp.SOURCE));
        var miss = mcp.call(mock(Member.class), null, LocalAiMcp.HELP, Map.of("query", "멤버십 양도"));
        assertThat(miss.message()).contains("찾지 못했어요");
        assertThat(miss.sources()).isEmpty();
        verifyNoInteractions(stores, posts, reservations);
        responses.verify();
    }

    @Test
    void resolvesTheCurrentPublicStoreOnTheServerWithoutSharingItsIdOrPrivateFields() {
        admitAdmin();
        UUID publicId = UUID.randomUUID();
        var store = StoreResponse.builder().id(21L).publicId(publicId.toString()).name("RESERVE").address("서울 송파구").build();
        when(stores.getStoreByPublicId(publicId)).thenReturn(store);
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(request -> assertThat(((org.springframework.mock.http.client.MockClientHttpRequest) request).getBodyAsString())
                        .contains("@current").doesNotContain(publicId.toString(), "서울 송파구"))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"가게 화면을 열었어요."}]},
                         {"type":"function_call","name":"get_store_details","arguments":"{\\"store\\":\\"@current\\"}"}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "이 가게의 상세 페이지를 열어줘", true, null, null, publicId.toString())).getBody().getData();
        assertThat(result.stores()).containsExactly(new LocalAiAssistantController.StoreMatch(publicId.toString(), "RESERVE", "서울 송파구", null));
        assertThat(result.message()).contains("아래에서 열 수 있어요").doesNotContain("열었어요");
        verify(stores).getStoreByPublicId(publicId);
        verifyNoInteractions(reservations);
        responses.verify();
    }

    @Test
    void requiresAValidPublicStoreIdAndRefusesMissingOrUnpublishedPageContext() {
        login(true);
        var invalid = new LocalAiAssistantController.Turn(id, "이 가게 알려줘", true, "low", null, "/admin?session=secret");
        assertThatThrownBy(() -> controller.search(invalid))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        var member = mock(Member.class);
        var missing = mcp.call(member, null, LocalAiMcp.DETAILS, Map.of("store", "@current"));
        assertThat(missing.stores()).isEmpty();
        assertThat(missing.message()).contains("가게 이름");
        verifyNoInteractions(limits, stores);
        when(stores.getStoreByPublicId(id)).thenThrow(StoreException.notFound());
        var hidden = mcp.call(member, id.toString(), LocalAiMcp.DETAILS, Map.of("store", "@current"));
        assertThat(hidden.stores()).isEmpty();
        assertThat(hidden.message()).contains("공개된 가게를 찾지 못했어요");
        responses.verify();
    }

    @Test
    void remembersThePickedStoreAndConditionsButResolvesItsIdentityOnlyInsideReserve() {
        admitAdmin();
        var selected = UUID.randomUUID();
        var currentPage = UUID.randomUUID();
        var date = ServiceTime.today().plusDays(2);
        var context = new LocalAiSearchContext(selected.toString(), "공방", "성수", date.toString(), 2, "14:00");
        when(stores.getStoreByPublicId(selected)).thenReturn(StoreResponse.builder()
                .id(37L).publicId(selected.toString()).name("테스트 공방").reservationEnabled(true).build());
        when(reservations.getAvailability(37L, date)).thenReturn(List.of());
        var toolArguments = Map.of("store", "@selected", "date", date.toString(), "guests", 3, "fromTime", "14:00");
        var mapper = new ObjectMapper();
        var providerReply = mapper.createObjectNode().put("status", "completed");
        providerReply.putArray("output").addObject().put("type", "function_call").put("name", LocalAiMcp.AVAILABILITY)
                .put("arguments", mapper.valueToTree(toolArguments).toString());
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(request -> {
                    String body = ((org.springframework.mock.http.client.MockClientHttpRequest) request).getBodyAsString();
                    assertThat(body).contains("@selected", "공방", "성수", date.toString(), "14:00")
                            .doesNotContain(selected.toString(), currentPage.toString());
                    var input = mapper.readTree(body).path("input");
                    assertThat(input.isArray()).isTrue();
                    assertThat(input.toString()).contains("성수");
                    assertThat(input.get(0).toString()).doesNotContain("성수");
                    assertThat(input.get(1).path("content").asText()).doesNotContain("성수");
                }).andRespond(withSuccess(providerReply.toString(), MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "그 가게에 3명이면?", true, "medium", null, currentPage.toString(), context))
                .getBody().getData();
        assertThat(result.searchContext()).isEqualTo(new LocalAiSearchContext(selected.toString(), "공방", "성수", date.toString(), 3, "14:00"));
        verify(stores).getStoreByPublicId(selected);
        verify(reservations).getAvailability(37L, date);
        responses.verify();
    }

    @Test
    void replacesAnOldTimeWindowWithoutDroppingTheSelectedStoreDateOrParty() {
        admitAdmin();
        var date = ServiceTime.today().plusDays(1);
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("테스트 공방").reservationEnabled(true).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(
                new SlotAvailabilityResponse("17:30", true, 2), new SlotAvailabilityResponse("17:45", true, 2),
                new SlotAvailabilityResponse("19:15", true, 2)));
        var prior = new LocalAiSearchContext(id.toString(), null, null, date.toString(), 2, "15:30", "18:00");
        var previous = new LocalAiAssistantController.PreviousTurn("내일 2명 15:30~18:00 가능한 시간", "테스트 공방 · " + id, true);
        responses.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(jsonPath("$.input[0].content[0].text").value(containsString("다른 끝점은 null")))
                .andRespond(withSuccess("""
                        {"status":"completed","output":[{"type":"function_call","name":"get_store_availability",
                         "arguments":"{\\"store\\":\\"@selected\\",\\"date\\":null,\\"guests\\":null,\\"fromTime\\":\\"17:45\\",\\"untilTime\\":null,\\"period\\":\\"any\\",\\"reuseConditions\\":true}"}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.search(new LocalAiAssistantController.Turn(id,
                "같은 가게로 17:45 이후면 언제든 돼요. 끝 시간은 정하지 않았어요.", true, "medium", previous, null, prior))
                .getBody().getData();

        assertThat(result.searchContext()).isEqualTo(new LocalAiSearchContext(id.toString(), null, null, date.toString(), 2, "17:45", null));
        assertThat(result.stores()).singleElement().satisfies(match ->
                assertThat(match.availability().times()).containsExactly("17:45", "19:15"));
        assertThat(result.bookingDraft()).isNull();
        responses.verify();
    }

    @Test
    void resolvesTheExplicitStoreAndDateInAConversationalBookingQuestionWithoutCallingTheProvider() {
        admitAdmin();
        var other = UUID.randomUUID();
        var exact = StoreResponse.builder().id(61L).publicId(id.toString()).name("reserve").reservationEnabled(true).build();
        var sameLetters = StoreResponse.builder().id(62L).publicId(other.toString()).name("RESERVE").reservationEnabled(false).build();
        var prior = new LocalAiSearchContext(UUID.randomUUID().toString(), "리저브", "용산", ServiceTime.today().toString(), 2, "18:00");
        var tomorrow = ServiceTime.today().plusDays(1);
        when(stores.findPublicByExactName(eq("reserve"), anyInt())).thenReturn(List.of(sameLetters, exact));
        when(stores.getStoreByPublicId(id)).thenReturn(exact);
        when(reservations.getAvailability(61L, tomorrow)).thenReturn(List.of(new SlotAvailabilityResponse("11:00", true, 1)));

        var turn = new LocalAiAssistantController.Turn(id, "reserve 예약하고 싶어 내일 가능한 시간", true, "medium", null, null, prior);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::name).containsExactly("reserve");
        assertThat(result.message()).contains(tomorrow.toString(), "11:00").doesNotContain("18:00", "리저브");
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void modelCanExtractOtherConditionsButCannotReplaceAnExplicitStoreOrDate() throws Exception {
        admitAdmin();
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("reserve").reservationEnabled(true).build();
        var tomorrow = ServiceTime.today().plusDays(1);
        when(stores.findPublicByExactName(eq("reserve"), anyInt())).thenReturn(List.of(store));
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, tomorrow)).thenReturn(List.of(new SlotAvailabilityResponse("19:00", true, 2)));

        var mapper = new ObjectMapper();
        var response = mapper.createObjectNode().put("status", "completed");
        response.putArray("output").addObject().put("type", "function_call").put("name", LocalAiMcp.AVAILABILITY)
                .put("arguments", mapper.writeValueAsString(Map.of("store", "리저브", "date", "today", "guests", 2, "fromTime", "18:00")));
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess(response.toString(), MediaType.APPLICATION_JSON));

        var turn = new LocalAiAssistantController.Turn(id, "reserve 예약하고 싶어 내일 저녁 2명 가능한 시간", true, "medium", null, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).contains("reserve", tomorrow.toString(), "19:00", "2명").doesNotContain("리저브");
        verify(reservations).getAvailability(61L, tomorrow);
        responses.verify();
    }

    @Test
    void switchesToAnExplicitlyNamedStoreWithoutDroppingAnActiveBookingWindow() {
        admitAdmin();
        var first = UUID.randomUUID();
        var exact = StoreResponse.builder().id(61L).publicId(id.toString()).name("reserve").reservationEnabled(true).build();
        var similar = StoreResponse.builder().id(62L).publicId(first.toString()).name("RESERVE").reservationEnabled(false).build();
        var date = ServiceTime.today().plusDays(2);
        var context = new LocalAiSearchContext(first.toString(), "리저브", "용산", date.toString(), 3, "18:00", "21:00");
        when(stores.findPublicByExactName(eq("reserve"), anyInt())).thenReturn(List.of(similar, exact));
        when(stores.getStoreByPublicId(id)).thenReturn(exact);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(new SlotAvailabilityResponse("17:00", true, 3),
                new SlotAvailabilityResponse("19:00", true, 3), new SlotAvailabilityResponse("20:00", true, 2)));
        var turn = new LocalAiAssistantController.Turn(id, "아니 리저브 말고 reserve로", true, "medium", null, null, context);

        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).contains("reserve", "19:00", "3명").doesNotContain("17:00", "20:00");
        assertThat(result.searchContext()).isEqualTo(new LocalAiSearchContext(id.toString(), null, null, date.toString(), 3, "18:00", "21:00"));
        verify(stores, org.mockito.Mockito.never()).getStoreByPublicId(first);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void preparesOnlyAFreshAvailableSlotForTheSelectedStoreWithoutCreatingAReservation() {
        admitAdmin();
        var date = ServiceTime.today().plusDays(1);
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("reserve").reservationEnabled(true).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(
                new SlotAvailabilityResponse("11:00", true, 2), new SlotAvailabilityResponse("14:00", true, 3)));
        var context = new LocalAiSearchContext(id.toString(), null, null, date.toString(), 2, null);
        var previous = new LocalAiAssistantController.PreviousTurn("내일 언제 예약 가능해?", "예약 가능 시간을 조회했어요.\nreserve · " + id, true);
        var turn = new LocalAiAssistantController.Turn(id, "11시로 예약해줄 수 있어?", true, "high", previous, null, context);

        var result = controller.search(turn).getBody().getData();

        assertThat(result.bookingDraft()).isNotNull();
        assertThat(result.bookingDraft().storePublicId()).isEqualTo(id.toString());
        assertThat(result.bookingDraft().date()).isEqualTo(date.toString());
        assertThat(result.bookingDraft().time()).isEqualTo("11:00");
        assertThat(result.bookingDraft().guests()).isEqualTo(2);
        assertThat(result.message()).contains("예약 조건을 확인").doesNotContain("완료", "14:00");
        verify(reservations).getAvailability(61L, date);
        org.mockito.Mockito.verifyNoMoreInteractions(reservations);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"너 할 수 있는거", "가게 이름말고 너가 ai로 할 수 있는거", "AI야 뭐까지 가능해?", "너는 뭘 해 줄 수 있어?",
            "에이아이 님~ 어떤 일을 도와줄 수 있나요?", "도우미야, 네 기능을 소개해 주세요"})
    void explainsCapabilitiesWithoutRequestingAStoreOrSpendingCredits(String question) {
        admitAdmin();
        var previous = new LocalAiAssistantController.PreviousTurn("가게 알려줘", "어떤 가게인지 알려주세요.");
        var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", previous, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.message()).contains("가게", "빈자리", "예약 신청", "확인한 뒤").doesNotContain("MCP", "POST");
        assertThat(result.bookingDraft()).isNull();
        org.mockito.Mockito.verifyNoInteractions(stores, reservations);
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"예약금이 무료인 가게 리스트", "예약금이 무료인 가게 알려줘", "예약금 0원인 곳 어디야?",
            "AI야, 예약금 안 내도 되는 곳 좀 찾아줄래?", "에이아이야! 예약금이 필요 없는 매장 목록 보여 주세요",
            "AI 야~ 보증금 안 내는 곳만 알려줘", "예약금이 공짜인 가게 추천해 줄래요?"})
    void returnsOnlyStoresWithoutADepositEvenAfterAnotherTopic(String question) {
        admitAdmin();
        var free = StoreResponse.builder().id(61L).publicId(id.toString()).name("공방").noShowDeposit(0).build();
        var paid = StoreResponse.builder().name("예약금 필요").noShowDeposit(2000).build();
        when(stores.findPublicWithoutDeposit(null, 5)).thenReturn(List.of(free, paid));
        var previous = new LocalAiAssistantController.PreviousTurn("예약해줘", "언제 방문하고 싶으세요?");
        var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", previous, null);
        var result = controller.search(turn).getBody().getData();

        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::name).containsExactly("공방");
        assertThat(result.message()).contains("예약금이 없는 가게");
        assertThat(result.bookingDraft()).isNull();
        verify(stores).findPublicWithoutDeposit(null, 5);
        org.mockito.Mockito.verifyNoInteractions(reservations);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "ai야 ", "AI야, ", "에이아이야! ", "AI 도우미야 "})
    void namedKoreanBookingChecksTheExactSlotAndReturnsADraftWithoutUsingTheModel(String address) {
        admitAdmin();
        var today = ServiceTime.today();
        var date = today.plusDays(3);
        var korean = (date.getYear() == today.getYear() ? "" : date.getYear() + "년 ")
                + date.getMonthValue() + "월 " + date.getDayOfMonth() + "일";
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("reserve").reservationEnabled(true).build();
        when(stores.findPublicByExactName(eq("reserve"), anyInt())).thenReturn(List.of(store));
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(
                new SlotAvailabilityResponse("11:00", true, 2), new SlotAvailabilityResponse("14:00", true, 3)));
        var turn = new LocalAiAssistantController.Turn(id, address + "reserve " + korean + " 11시로 1명 예약해줘", true, "medium", null, null);

        var result = controller.search(turn).getBody().getData();

        assertThat(result.bookingDraft()).isNotNull();
        assertThat(result.bookingDraft().storePublicId()).isEqualTo(id.toString());
        assertThat(result.bookingDraft().date()).isEqualTo(date.toString());
        assertThat(result.bookingDraft().time()).isEqualTo("11:00");
        assertThat(result.bookingDraft().guests()).isEqualTo(1);
        assertThat(result.message()).contains("예약 조건을 확인").doesNotContain("11:00–11:00", "완료", "14:00");
        verify(reservations).getAvailability(61L, date);
        org.mockito.Mockito.verifyNoMoreInteractions(reservations);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void doesNotOfferAClosedOrUnidentifiedReservationSlot() {
        admitAdmin();
        var date = ServiceTime.today().plusDays(2);
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("카페").reservationEnabled(true).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(new SlotAvailabilityResponse("14:00", true, 1)));
        var context = new LocalAiSearchContext(id.toString(), null, null, date.toString(), 3, null);
        var previous = new LocalAiAssistantController.PreviousTurn("가능해?", "카페 · " + id, true);

        var closed = controller.search(new LocalAiAssistantController.Turn(id, "오후 2시로 예약해주세요", true, "medium",
                previous, null, context)).getBody().getData();
        var noContext = controller.search(new LocalAiAssistantController.Turn(id, "오후 2시로 예약해주세요", true, "medium",
                null, null, null)).getBody().getData();

        assertThat(closed.bookingDraft()).isNull();
        assertThat(closed.message()).contains("3명이 예약할 자리가 없어요");
        assertThat(noContext.bookingDraft()).isNull();
        assertThat(noContext.message()).contains("가게와 날짜, 인원");
        verify(reservations).getAvailability(61L, date);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void looksUpTheNamedResultWithExistingConditionsWithoutModelInference() {
        admitAdmin();
        var date = ServiceTime.today().plusDays(1);
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("숲카페").reservationEnabled(true).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(
                new SlotAvailabilityResponse("17:00", true, 4), new SlotAvailabilityResponse("19:00", true, 4)));
        var context = new LocalAiSearchContext(null, "카페", "성수", date.toString(), 3, "18:00", "21:00");
        var prior = new LocalAiAssistantController.PreviousTurn("예약 찾아줘", "숲카페 · " + id + "\n다른 가게 · " + UUID.randomUUID(), true);

        var result = controller.search(new LocalAiAssistantController.Turn(id, "숲카페", true, "medium", prior, null, context)).getBody().getData();
        assertThat(result.searchContext().storePublicId()).isEqualTo(id.toString());
        assertThat(result.message()).contains("19:00", "3명").doesNotContain("17:00");
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void readsCurrentPublicWaitingAndStoreConditionsWithoutReturningOwnerMetadata() {
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("가게").ownerId(73L)
                .address("서울시 공원로 12").addressDetail("2층").openTime(LocalTime.of(10, 0)).closeTime(LocalTime.of(20, 0))
                .noShowDeposit(10000).bookingDeadlineHours(2).waitingIntakeMode("ONSITE").waitingPaused(true).waitingTeams(3L).build();
        when(stores.getStoreByPublicId(id)).thenReturn(store);

        var result = mcp.call(mock(Member.class), null, LocalAiMcp.DETAILS, Map.of("store", id.toString()));

        assertThat(result.message()).contains("서울시 공원로 12 2층", "10:00~20:00", "2시간 전", "10,000원", "일시 중지", "3팀")
                .doesNotContain("73", "개인 순번");
        assertThat(result.stores()).hasSize(1);
    }

    @Test
    void asksForAFreshDateThenReadsTheKoreanDateForTheSelectedStore() {
        admitAdmin();
        var store = StoreResponse.builder().id(61L).publicId(id.toString()).name("리저브").reservationEnabled(true).build();
        var stale = new LocalAiSearchContext(id.toString(), null, null, ServiceTime.today().minusDays(1).toString(), 2, null);
        when(stores.findPublicByExactName(eq("리저브"), anyInt())).thenReturn(List.of(store));
        when(stores.getStoreByPublicId(id)).thenReturn(store);

        var asked = controller.search(new LocalAiAssistantController.Turn(id, "리저브 예약해줘", true, "medium", null, null, stale)).getBody().getData();
        assertThat(asked.message()).contains("예약할 날짜를 알려주세요");
        assertThat(asked.searchContext().date()).isNull();
        verifyNoInteractions(reservations);

        var date = ServiceTime.today().plusDays(2);
        when(reservations.getAvailability(61L, date)).thenReturn(List.of(new SlotAvailabilityResponse("14:00", true, 4)));
        String answer = "%d년 %d월 %d일로".formatted(date.getYear(), date.getMonthValue(), date.getDayOfMonth());
        var dated = controller.search(new LocalAiAssistantController.Turn(id, answer, true, "medium", null, null, asked.searchContext())).getBody().getData();
        assertThat(dated.message()).contains(date.toString(), "2명", "14:00");

        var completion = new LocalAiAssistantController.Turn(id, "오케이 다 되엇어?", true, "medium", null, null, dated.searchContext());
        assertThat(controller.search(completion).getBody().getData().message()).startsWith("예약은 가게 페이지에서 신청해주세요.")
                .contains("14:00");
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        responses.verify();
    }

    @Test
    void keepsOnlyPublicConditionsFromARealToolResultAndRejectsInvalidHints() {
        String selected = id.toString();
        var prior = new LocalAiSearchContext(selected, "카페", "성수", "2099-01-10", 2, "10:00");
        var row = new LocalAiAssistantController.StoreMatch(selected, "샘플 카페", "공개 주소", null);
        var result = new LocalAiAssistantController.TurnResult(false, List.of(row), List.of(), "검색 결과");
        assertThat(LocalAiSearchContext.afterTool(prior, LocalAiMcp.STORES, Map.of("keyword", "카페", "region", "성수"), result)).isEqualTo(prior);
        var newSearch = new LocalAiAssistantController.TurnResult(false, List.of(), List.of(), "검색 결과");
        assertThat(LocalAiSearchContext.afterTool(prior, LocalAiMcp.STORES, Map.of("keyword", "공방", "region", "용산"), newSearch))
                .isEqualTo(new LocalAiSearchContext(null, "공방", "용산", null, null, null));
        assertThat(LocalAiSearchContext.afterTool(prior, LocalAiMcp.MY_RESERVATIONS, Map.of(), result)).isNull();
        assertThatThrownBy(() -> new LocalAiSearchContext("/member", null, null, null, null, null)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> new LocalAiSearchContext(selected, "x".repeat(81), null, null, null, null)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> new LocalAiSearchContext(selected, null, null, "2099-02-30", 2, null)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> new LocalAiSearchContext(selected, null, null, null, 0, "25:01")).isInstanceOf(BusinessException.class);
    }

    @Test
    void retainsRefundEvidenceInAQuestionWithHigherScoringNonPolicyKeywords() {
        String question = "예약 신청과 예약 방법은 알아요. 승인과 확정 이후 환불은 어떻게 되나요?";
        var help = mcp.help();
        var evidence = help.forQuestion(question, null);
        assertThat(evidence).extracting(PublicHelp.Article::id).containsExactly("cancel");
        assertThat(help.lookup(question).message()).isEqualTo(evidence.getFirst().a());
    }

    @Test
    void holdsUnpublishedFinancialClaimsEvenOnAFollowupWithoutMatchingDocuments() {
        var previous = new LocalAiAssistantController.PreviousTurn("노쇼 위약금 알려줘", "공개 FAQ를 확인해주세요.");
        assertThat(mcp.help().forQuestion(previous.question(), null)).isEmpty();
        assertThat(PublicHelp.requiresVerification(previous.question(), null, List.of())).isTrue();
        assertThat(PublicHelp.requiresVerification("더 자세히 설명해줘", previous, List.of())).isTrue();
        assertThat(PublicHelp.requiresVerification("안녕하세요", previous, List.of())).isFalse();
        var missing = PublicHelp.answer("위약금을 전액 돌려줘요.", List.of(), true);
        assertThat(missing.message()).contains("공개 FAQ에서 확인할 수 없어요").doesNotContain("전액");
        var refund = mcp.help().forQuestion("환불돼?", null);
        assertThat(refund).extracting(PublicHelp.Article::id).containsExactly("cancel");
        assertThat(PublicHelp.answer("모두 전액 환불이에요. [[faq:cancel]]", refund, true).message()).isEqualTo(refund.getFirst().a());
    }

    @Test
    void permitsOnlyActiveLocalProQueriesWithoutManagerToolsOrProviderCalls() {
        Member member = mock(Member.class);
        when(member.getId()).thenReturn(7L);
        when(member.isBusiness()).thenReturn(true);
        when(member.hasPro(any(Instant.class))).thenReturn(true);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(7, id)).thenReturn(release);
        assertThatThrownBy(controller::status).isInstanceOf(BusinessException.class);
        when(limits.offline()).thenReturn(true);
        var status = controller.status().getBody().getData();
        assertThat(status.available()).isTrue();
        assertThat(status.localAutomation()).isFalse();
        assertThat(status.cache()).isNull();
        assertThat(status.providerName()).isNull();
        var command = new LocalAiAssistantController.Turn(id, "이 가게 예약 취소해줘", true, null, null, null);
        assertThat(controller.search(command).getBody().getData().message()).contains("프로 미리보기");
        verify(limits).reserveLookup(7, id);
        verifyNoInteractions(reservations, stores, chats, notifications);
        responses.verify();
        when(member.isAccountProtected()).thenReturn(true);
        assertThatThrownBy(controller::status).isInstanceOf(BusinessException.class);
        when(member.isAccountProtected()).thenReturn(false);
        when(member.hasPro(any(Instant.class))).thenReturn(false);
        assertThatThrownBy(() -> controller.search(command)).isInstanceOf(BusinessException.class);
    }


    @ParameterizedTest
    @ValueSource(strings = {"내 예약 내역 보지 마세요", "내 예약 조회는 하지 말아줘", "찜 가게는 찾아보지 않아도 돼요"})
    void acknowledgesDeclinedReadsWithoutSpendingProviderCredits(String question) {
        admitAdmin();
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(result.message()).contains("조회하지 않았");
        verifyNoInteractions(reservations, favorites, stores);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @Test
    void distinguishesASeparateSubjectFromAStoreOrTimeModifier() {
        var help = mcp.help();
        for (String question : List.of("식당 리뷰는 어디서 써요?", "점심 자리 미리 잡고 싶어요", "미용실 후기는 어디서 쓰나요?",
                "식당 후기는 어느 메뉴에서 남겨요?",
                "다음 주에 갈 곳의 자리를 미리 잡고 싶어요", "약속한 방문 일정을 포기하려면 어느 화면에서 하나요?")) {
            assertThat(PublicFaqQuery.parse("리저브 FAQ " + question, help).orElseThrow().searchable()).isTrue();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"제가 운영 중인 가게도 서비스에 올릴 수 있나요?", "저희가 직접 운영하는 매장을 리저브에 등록하는 방법",
            "제가 운영하는 가게도 앱에 입점할 수 있을까요?"})
    void publicRegistrationProcessNeverSendsFirstPersonTextToAVectorService(String subject) {
        admitAdmin();
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var article = mcp.help().exactArticle("제가 운영하는 가게는 어떻게 등록하나요?").orElseThrow();
        var question = "리저브 FAQ " + subject;
        var parsed = PublicFaqQuery.parse(question, mcp.help()).orElseThrow();
        assertThat(parsed.direct()).isEqualTo(article);
        assertThat(parsed.text()).isEqualTo(article.q());
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "medium", null, null))
                .getBody().getData();
        assertThat(result.message()).isEqualTo(article.a());
        assertThat(result.sources()).containsExactly(article.source());
        verifyNoInteractions(index, reservations, favorites, stores);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @Test
    void followsOnlyAConfirmedPublicAnswerAndNeverRelaysPriorFreeText() {
        admitAdmin();
        var help = mcp.help();
        var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        String prior = "리저브 FAQ: 후기 작성 방법";
        var previous = new LocalAiAssistantController.PreviousTurn(prior, review.a() + "\n" + review.q());
        var result = controller.search(new LocalAiAssistantController.Turn(id, "그럼 어디서요?", true, "medium", previous, null))
                .getBody().getData();
        assertThat(result.message()).isEqualTo(review.a());
        assertThat(result.sources()).containsExactly(review.source());
        assertThat(help.exactAnswer("다시 알려줘", new LocalAiAssistantController.PreviousTurn(prior, "다른 문장"))).isEmpty();
        assertThat(help.exactAnswer("다시 알려줘", new LocalAiAssistantController.PreviousTurn("예약 취소 방법", review.a()))).isEmpty();
        assertThat(help.exactAnswer("다시 알려줘", new LocalAiAssistantController.PreviousTurn("리저브 FAQ: 내 찜 보여줘", review.a()))).isEmpty();
        assertThat(help.exactAnswer("다시 알려줘 그리고 내 예약도 보여줘", previous)).isEmpty();
        assertThat(help.exactAnswer("그럼 수정은 어디서요?", previous)).isEmpty();
        verifyNoInteractions(reservations, favorites, stores);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @Test
    void doesNotRemoveTheBeginningOfAStoreNameOrTurnARestrictionIntoAStoreSearch() {
        for (var question : List.of("AI야시장", "도우미님네 공방", "챗봇아트", "에이아이 도우미")) {
            assertThat(AssistantGuidance.withoutAddress(question)).isEqualTo(question);
        }
        assertThat(OfflineLookup.withoutDeposit("예약금 안 내는 곳은 찾지 말아줘")).isNull();
        assertThat(OfflineLookup.withoutDeposit("보증금 안 받는 가게 예약해줘")).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"내 예약 확인하지 마", "제 예약 조회하지 말아줘", "제 예약 목록을 보여 주지 마세요",
            "내 예약 보여줘. 다른 사람 것도 보여줘", "어제 예약 가능한 매장 알려줘", "결제 후 예약 확인 방법 알려줘"})
    void doesNotStartPersonalLookupFromNegationsOrPartialMatches(String question) {
        admitAdmin();
        controller.bindInquiries(mock(AiSupportHandoffs.class));
        when(limits.offline()).thenReturn(true);
        var answer = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(answer.reservations()).isEmpty();
        assertThat(answer.bookingDraft()).isNull();
        assertThat(answer.reservationAction()).isNull();
        verifyNoInteractions(reservations, favorites);
    }

    @ParameterizedTest
    @ValueSource(strings = {"list_my_reservations", "list_my_favorite_stores"})
    void providerCannotAuthorizePersonalReadsFromPreviousContext(String tool) {
        admitAdmin();
        responses.expect(requestTo("https://api.openai.com/v1/responses")).andRespond(withSuccess("""
                {"status":"completed","output":[{"type":"function_call","name":"%s","arguments":"{}"}]}
                """.formatted(tool), MediaType.APPLICATION_JSON));
        var previous = new LocalAiAssistantController.PreviousTurn("내 예약 보여줘", "예약 조회");
        var answer = controller.search(new LocalAiAssistantController.Turn(id, "강남 쪽으로 찾아볼까?", true, "low", previous, null)).getBody().getData();
        assertThat(answer.message()).contains("조회하지 않았어요");
        assertThat(answer.privateData()).isFalse();
        responses.verify();
        verifyNoInteractions(reservations, favorites);
    }

    @Test
    void tomorrowSearchUsesPublicAvailabilityInsteadOfPersonalReservations() {
        admitAdmin();
        controller.bindInquiries(mock(AiSupportHandoffs.class));
        var store = StoreResponse.builder().id(19L).publicId(UUID.randomUUID().toString()).name("샘플 카페")
                .reservationEnabled(true).bookingType("SLOT").build();
        var date = ServiceTime.today().plusDays(1);
        when(stores.searchStoresPaged(new StoreService.SearchScope(null, null, "서울 강남"), "카페", "rating", 0, 5, null, null))
                .thenReturn(new PageImpl<>(List.of(store)));
        when(reservations.getAvailability(19L, date)).thenReturn(List.of(
                new SlotAvailabilityResponse("17:00", true, 3), new SlotAvailabilityResponse("17:30", true, 2)));
        var question = "서울 강남에서 내일 오후 5시 반 두 명 예약 가능한 카페 알려줘";
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(result.privateData()).isFalse();
        assertThat(result.stores()).singleElement().satisfies(row -> assertThat(row.availability().times()).containsExactly("17:30"));
        assertThat(result.searchContext().guests()).isEqualTo(2);
        assertThat(result.bookingDraft()).isNull();
        verify(reservations).getAvailability(19L, date);
        org.mockito.Mockito.verifyNoMoreInteractions(reservations);
        responses.verify();
    }

    @Test
    void publicStoreFollowupsRecheckTheDisplayedIdsAndHonorClosureDates() {
        admitAdmin();
        when(limits.offline()).thenReturn(true);
        var paid = UUID.randomUUID();
        var free = UUID.randomUUID();
        var tomorrow = ServiceTime.today().plusDays(1).toString();
        var first = StoreResponse.builder().publicId(paid.toString()).name("가게").noShowDeposit(7000).build();
        var second = StoreResponse.builder().publicId(free.toString()).name("가게").noShowDeposit(0).openTime(LocalTime.NOON)
                .closeTime(LocalTime.of(20, 0)).closedDays(List.of(2)).closedDates(List.of(tomorrow)).build();
        when(stores.getStoreByPublicId(paid)).thenReturn(first);
        when(stores.getStoreByPublicId(free)).thenReturn(second);
        var previous = new LocalAiAssistantController.PreviousTurn("서울 카페 찾아줘", "가게 · " + paid + "\n가게 · " + free);
        var context = new LocalAiSearchContext(null, "카페", "서울", null, null, null);
        java.util.function.Function<String, LocalAiAssistantController.TurnResult> ask = q -> controller.search(
                new LocalAiAssistantController.Turn(id, q, true, "low", previous, null, context)).getBody().getData();
        assertThat(ask.apply("두 번째는 몇 시까지 해?").message()).contains("20:00");
        assertThat(ask.apply("두 번째 가게 내일 영업시간 알려줘").message()).contains("휴무일").doesNotContain("20:00");
        assertThat(ask.apply("두 번째 휴무일?").message()).contains("화요일", tomorrow);
        var result = ask.apply("그중에서 예약금 없는 곳만 보여줘");
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(free.toString());
        assertThat(result.searchContext().storePublicId()).isEqualTo(free.toString());
        assertThat(ask.apply("세 번째 휴무일?").stores()).isEmpty();
        verify(stores).getStoreByPublicId(paid);
        verify(stores, org.mockito.Mockito.times(4)).getStoreByPublicId(free);
        org.mockito.Mockito.verifyNoMoreInteractions(stores);
        verifyNoInteractions(reservations, favorites);
    }

    private LocalAiAssistantController.Turn turn(boolean consent) {
        return new LocalAiAssistantController.Turn(id, "성수 근처 카페 찾아줘", consent, null, null, null);
    }

    @Test
    void visitDateFiltersOnlyTheMembersRecentReservations() {
        admitAdmin();
        controller.bindInquiries(mock(AiSupportHandoffs.class));
        var member = (Member) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        var tomorrow = ServiceTime.today().plusDays(1);
        var first = ReservationResponse.builder().storeName("첫 가게").reservationDate(tomorrow)
                .reservationTime(LocalTime.NOON).status("CONFIRMED").build();
        var second = ReservationResponse.builder().storeName("다른 가게").reservationDate(tomorrow.plusDays(1))
                .reservationTime(LocalTime.NOON).status("CONFIRMED").build();
        when(reservations.getMyReservations(member, 0, 5, null, null, "recent")).thenReturn(new PageImpl<>(List.of(first, second)));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "내일 예약한 거 보여줄래?", true, "low", null, null))
                .getBody().getData();
        assertThat(result.privateData()).isTrue();
        assertThat(result.reservations()).extracting(LocalAiAssistantController.ReservationSummary::storeName).containsExactly("첫 가게");
        responses.verify();
        verifyNoInteractions(stores, favorites);
    }

    @Test
    void availabilityForAnOrdinalUsesTheDisplayedStoreNotTheTopSearchHit() {
        admitAdmin();
        var first = UUID.randomUUID();
        var date = ServiceTime.today().plusDays(2);
        var previous = new LocalAiAssistantController.PreviousTurn("공방 찾아줘", "첫 가게 · " + first + "\n다른 가게 · " + UUID.randomUUID());
        var prior = new LocalAiSearchContext(null, "공방", null, null, null, null);
        when(stores.getStoreByPublicId(first)).thenReturn(StoreResponse.builder().id(21L).name("첫 가게")
                .publicId(first.toString()).reservationEnabled(true).bookingType("SLOT").build());
        when(reservations.getAvailability(21L, date)).thenReturn(List.of(new SlotAvailabilityResponse("11:00", true, 3)));
        var result = controller.search(new LocalAiAssistantController.Turn(id, "첫 번째 가게 모레 3명 빈자리?", true, "low", previous, null, prior))
                .getBody().getData();
        assertThat(result.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(first.toString());
        assertThat(result.searchContext().guests()).isEqualTo(3);
        assertThat(result.bookingDraft()).isNull();
        verify(stores).getStoreByPublicId(first);
        verify(reservations).getAvailability(21L, date);
        org.mockito.Mockito.verifyNoMoreInteractions(stores, reservations);
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"내일 5시 두 명 예약 가능한 카페 찾아줘", "모레 0명 빈자리?", "예약 가능한 가게 있어?",
            "첫 번째 가게 모레 빈자리?", "두 번째 휴무일?", "그중에 예약금 없는 가게만 알려줘"})
    void ambiguousQueriesAndDuplicateRowsDoNotBroadenTheLookup(String question) {
        admitAdmin();
        var same = UUID.randomUUID();
        var previous = new LocalAiAssistantController.PreviousTurn("공방 찾아줘", "첫 가게 · " + same + "\n다른 가게 · " + same);
        var prior = new LocalAiSearchContext(null, "공방", null, null, null, null);
        var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", previous, null, prior))
                .getBody().getData();
        assertThat(result.needsCondition()).isTrue();
        assertThat(result.stores()).isEmpty();
        assertThat(result.bookingDraft()).isNull();
        assertThat(result.reservationAction()).isNull();
        verifyNoInteractions(stores, reservations, favorites);
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({"RESERVE FAQ 홍보 글 찾아줘,search", "리저브 FAQ 내 예약 내역 보여줘,private", "리저브 FAQ 예약은 어떻게 하나요?,exact"})
    void proPreviewHonorsThePublicFaqBoundaryBeforeCheckingForLookups(String question, String type) {
        var member = mock(Member.class);
        when(member.getId()).thenReturn(7L);
        when(member.isBusiness()).thenReturn(true);
        when(member.hasPro(any(Instant.class))).thenReturn(true);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(7, id)).thenReturn(release);
        when(limits.offline()).thenReturn(true);
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        var registry = new SimpleMeterRegistry();
        try {
            controller.bindMetrics(registry);
            var result = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
            if ("exact".equals(type)) {
                var article = mcp.help().exactArticle("예약은 어떻게 하나요?").orElseThrow();
                assertThat(result.message()).isEqualTo(article.a());
                assertThat(result.sources()).containsExactly(article.source());
                assertThat(registry.get("reserve.ai.public_faq").tags("route", "exact", "result", "answered").counter().count())
                        .isEqualTo(1);
            } else {
                assertThat(result.sources()).isEmpty();
                assertThat(result.message()).contains("공개", "확인");
                if ("private".equals(type)) {
                    assertThat(result.privateData()).isTrue();
                    assertThat(registry.get("reserve.ai.public_faq").tags("route", "scope", "result", "abstained").counter().count())
                            .isEqualTo(1);
                }
            }
            assertThat(result.posts()).isEmpty();
            assertThat(result.stores()).isEmpty();
            assertThat(result.reservations()).isEmpty();
            assertThat(result.bookingDraft()).isNull();
            assertThat(result.reservationAction()).isNull();
            assertThat(result.controls()).isNull();
        } finally {
            registry.close();
        }
        verify(limits).reserveLookup(7, id);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        verifyNoInteractions(index, stores, posts, reservations, favorites, chats, notifications);
        responses.verify();
    }

    @ParameterizedTest
    @CsvSource({
            "지금 너에게 어떤 작업을 요청해도 되나요?,빈자리",
            "AI야! 채팅방에서 쓸 수 있는 기능을 좀 소개해 줄래?,내 예약",
            "리저브님 여기에서 뭘 부탁할 수 있을까요?,확인한 뒤",
            "여기서 무엇을 요청할 수 있습니까?,확인한 뒤",
            "제 예약은 굳이 확인 안 하셔도 됩니다,조회하지 않았",
            "찜 목록을 보여 달라고 한 게 아니에요,조회하지 않았",
            "내 메시지는 안 읽어도 괜찮아요,조회하지 않았",
            "제 알림을 읽어 달라는 뜻은 아니야,조회하지 않았"
    })
    void handlesFeatureQuestionsAndRefusedReadsLocally(String question, String expected) {
        admitAdmin();
        var answer = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(answer.message()).contains(expected);
        assertThat(answer.bookingDraft()).isNull();
        assertThat(answer.reservationAction()).isNull();
        assertThat(answer.controls()).isNull();
        verifyNoInteractions(stores, posts, reservations, favorites, chats, notifications);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"보증금 1원도 내지 않는 매장만 추려 볼까요?", "혹시 어디 있나요? 노쇼 방지금 전혀 없는 업체",
            "예약금 안 거는 곳들만 모아서 보여 줄래요?"})
    void routesGroupedAndInvertedSearchesOnlyToThePublicNoDepositList(String question) {
        admitAdmin();
        var answer = controller.search(new LocalAiAssistantController.Turn(id, question, true, "low", null, null)).getBody().getData();
        assertThat(answer.message()).contains("예약금이 없는 가게");
        assertThat(answer.bookingDraft()).isNull();
        assertThat(answer.reservationAction()).isNull();
        verify(stores).findPublicWithoutDeposit(null, 5);
        org.mockito.Mockito.verifyNoMoreInteractions(stores);
        verifyNoInteractions(posts, reservations, favorites, chats, notifications);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any());
        responses.verify();
    }

    @Test
    void keepsQuotedActionsAndExclusionsOutOfTheNewReadPatterns() {
        for (String question : List.of("예약금 조금 받는 가게 모아 볼까?", "예약금 한 푼도 없는 매장은 빼고 찾아줘",
                "보증금이 안 드는 곳을 골라서 결제해줘", "예약금 없는 곳은 모아 보지 마", "보증금 없는 매장만 추려서 내 예약도 보여줘")) {
            assertThat(OfflineLookup.parse(question)).as(question).isNull();
        }
        assertThat(AssistantGuidance.withoutAddress("리저브야 공방 예약해 줘")).isEqualTo("리저브야 공방 예약해 줘");
        assertThat(AssistantGuidance.declinesLookup("내예약은확인안했어")).isFalse();
        assertThat(AssistantGuidance.declinesLookup("찜목록알려달라는뜻이야")).isFalse();
    }

    private void admitAdmin() {
        login(true);
        when(limits.acquire(7, id)).thenReturn(release);
        when(limits.configured()).thenReturn(true);
    }

    private void login(boolean admin) {
        Member principal = mock(Member.class);
        when(principal.getId()).thenReturn(7L);
        when(principal.isAdmin()).thenReturn(admin);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
    }
}
