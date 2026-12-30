package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class OfflineLookupTest {
    @ParameterizedTest
    @ValueSource(strings = {"취소할까", "남의 예약 찾아줘", "가게 삭제해줘", "내 예약 취소하지 마", "찜한 가게 지워줘", "고객 명단 검색", "전화번호 찾아줘"})
    void cannotConvertAnUnsafeOrAmbiguousRequestToAnAction(String text) {
        assertThat(OfflineLookup.parse(text)).isNull();
    }

    @Test
    void routesExplicitReadsOnly() {
        assertThat(OfflineLookup.parse("예약금이 무료인 가게 리스트").arguments())
                .isEqualTo(Map.of("keyword", "예약금 없는 가게", "region", ""));
        assertThat(OfflineLookup.parse("서울 예약금 없는 가게 알려줘").arguments())
                .isEqualTo(Map.of("keyword", "예약금 없는 가게", "region", "서울"));
        assertThat(OfflineLookup.parse("예약금 없는 가게 말고 결제 취소해줘")).isNull();
        assertThat(OfflineLookup.parse("내 예약 내역 보여줘").tool()).isEqualTo(LocalAiMcp.MY_RESERVATIONS);
        assertThat(OfflineLookup.parse("내 찜한 가게 알려줘").tool()).isEqualTo(LocalAiMcp.MY_FAVORITES);
        assertThat(OfflineLookup.parse("가을 피드 검색해줘").arguments()).isEqualTo(Map.of("keyword", "가을", "scope", "feed"));
        assertThat(OfflineLookup.parse("이 가게 영업시간").arguments()).isEqualTo(Map.of("store", "@current"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"AI야시장", "AI 카페", "에이아이 공방 예약해줘", "내일 AI야 11시 1명", "예약금 없는 곳 말고", "AI야"})
    void doesNotTrimPartsOfStoreNamesOrTreatNegationAsAFreeSearch(String text) {
        assertThat(AssistantGuidance.withoutAddress(text)).isEqualTo(text);
        assertThat(OfflineLookup.withoutDeposit(text)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"대화방에서 이용할 수 있는 기능들이 뭐가 있나요?", "여기서 쓸 수 있는 기능은 뭐가 있죠?",
            "채팅에서 활용할 수 있는 기능 좀 알려주세요"})
    void describesAvailableFeaturesWithoutInferringARead(String question) {
        var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), question, true, "low", null, null);
        assertThat(AssistantGuidance.answer(turn, true).message()).contains("빈자리", "내 예약", "확인한 뒤");
        assertThat(OfflineLookup.parse(question)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"내 찜을 알려 달란 말은 아니었어요", "받은 알림을 읽어 달라는 의미가 아녔어",
            "제 예약을 확인해 달라고 한 이야기는 아닌데요"})
    void respectsCorrectionsWithoutAccessingPersonalRecords(String question) {
        var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), question, true, "low", null, null);
        assertThat(AssistantGuidance.answer(turn, true).message()).contains("조회하지 않았");
        assertThat(OfflineLookup.parse(question)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"노쇼 방지금 없는 업체도 있을까요?", "예약금이 공짜인 곳이 있어?", "보증금을 전혀 받지 않는 가게가 있나요?"})
    void recognizesAnExistenceQuestionOnlyForAnExplicitZeroDeposit(String question) {
        assertThat(OfflineLookup.parse(question)).isEqualTo(new OfflineLookup(LocalAiMcp.STORES,
                Map.of("keyword", OfflineLookup.WITHOUT_DEPOSIT, "region", "")));
    }

    @Test
    void rejectsCompoundSearchesWithoutMistakingAnAffirmationForARefusal() {
        for (var question : List.of("예약금 없는 데가 있으면 바로 예약해", "보증금 없는 곳이 있어도 추천하지 마세요",
                "노쇼 방지금 없는 가게도 있나요? 내 찜도 보여줘", "보증금 1원만 내는 곳이 있어요?",
                "예약금 없는 곳도 있나요? 결제도 부탁해요", "채팅에서 이용할 수 있는 기능 말고 내 예약을 바꿔줘")) {
            assertThat(OfflineLookup.parse(question)).as(question).isNull();
        }
        assertThat(AssistantGuidance.declinesLookup("내예약을조회해달라는말이맞아요")).isFalse();
        assertThat(AssistantGuidance.declinesLookup("내찜을보여달라는얘기였어요")).isFalse();
    }

    @Test
    void answersOnlyRelevantPartsOfTheGuideAndDescribesRealCapabilities() {
        var first = new LocalAiAssistantController.Turn(UUID.randomUUID(),
                "전시 체험은 방문 날짜만 고르는 방식이면 어느 화면에서 신청하고 한 예약에 몇 명까지 받나요?", true, "medium", null, null);
        var answer = AssistantGuidance.answer(first, true);
        assertThat(answer.message()).contains("가게 상세", "20명", "남은 자리");
        assertThat(answer.sources().getFirst().path()).isEqualTo("/guide/user#reservation");
        var previous = new LocalAiAssistantController.PreviousTurn(first.question(), answer.message());
        var follow = new LocalAiAssistantController.Turn(UUID.randomUUID(), "아니, 인원 제한을 묻는 게 아니에요. 그럼 시간까지 따로 골라야 해요?",
                true, "medium", previous, null);
        assertThat(AssistantGuidance.answer(follow, true).message()).contains("시간은 따로").doesNotContain("20명");
        for (String question : List.of("너 지금 MCP 쓸 수 있어?", "너는 도대체 직접 해줄 수 있는게 뭐야 조회말고 post같은거")) {
            var request = new LocalAiAssistantController.Turn(UUID.randomUUID(), question, true, "medium", null, null);
            assertThat(AssistantGuidance.answer(request, true).message()).contains("MCP", "확인한 뒤", "로컬");
        }
        assertThat(LocalAiMemberTools.parse("지금 계절 효과 꺼줄 수 있어?").arguments()).containsEntry("value", "off");
        assertThat(LocalAiMemberTools.parse("계절 효과 꺼주지 마")).isNull();
        var ask = new LocalAiAssistantController.Turn(UUID.randomUUID(),
                "그럼 예약 해조 너 추천 가게로 추천 시간 날짜 전부 너 뜻대로", true, "medium", null, null);
        assertThat(AssistantGuidance.recommendation(ask)).containsEntry("date", "tomorrow").containsEntry("reuseConditions", false);
    }

    @Test
    void separatesEverydayExplanationsFromMemberTasks() {
        assertThat(AssistantGuidance.generalExplanation("종이가 물에 젖으면 약해지는 이유를 한 문장으로 설명해줘.")).isTrue();
        assertThat(AssistantGuidance.generalExplanation("얼음은 왜 물에 떠?")).isTrue();
        assertThat(AssistantGuidance.generalExplanation("무지개가 생기는 원리는 뭔가요?")).isTrue();
        for (String question : List.of("예약이 안 되는 이유를 알려줘", "계정 정지 이유를 알려줘", "인증번호가 안 오는 이유를 설명해 줘",
                "패스키가 왜 안 돼?", "내 계좌가 왜 막혔어?", "관리자 승인이 왜 안 나?", "왜 010 1234 5678로 연락이 안 돼?",
                "취소 수수료 차이 알려줘", "왜 로그인이 안 되나요?", "결제 실패 이유를 알려줘", "가게를 삭제해 줘")) {
            assertThat(AssistantGuidance.generalExplanation(question)).as(question).isFalse();
        }
        var prior = new LocalAiAssistantController.PreviousTurn("예약금 없는 가게 알려줘", "예약금이 없는 가게예요.\n가게 · " + UUID.randomUUID());
        var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), "답답해", true, "medium", prior, null);
        var answer = AssistantGuidance.answer(turn, true);
        assertThat(answer.message()).contains("첫 번째 가게");
        assertThat(answer.bookingDraft()).isNull();
        assertThat(answer.supportOffer()).isNull();
    }

    @Test
    void offlineStillNeedsLocalRedisAndCannotSpend() {
        var env = new MockEnvironment().withProperty("reserve.ai.offline-only", "true");
        var access = AiAssistantAccess.local(Instant.EPOCH);
        env.setProperty("OPENAI_API_KEY", "fixture");
        assertThat(access.apiKey(env)).isEmpty();
        var redis = mock(StringRedisTemplate.class);
        var limits = access.limits(redis, RedisNamespace.LOCAL, env);
        assertThat(limits.configured()).isTrue();
        assertThat(limits.providerAvailable()).isFalse();
        assertThatThrownBy(() -> limits.reserveProvider(1L, UUID.randomUUID())).isInstanceOf(RuntimeException.class);
        assertThat(access.limits(null, RedisNamespace.LOCAL, env).configured()).isFalse();
        assertThat(access.limits(redis, RedisNamespace.PRODUCTION, env).configured()).isFalse();
        env.setActiveProfiles("prod");
        env.setProperty("reserve.ai.pilot.enabled", "true");
        assertThat(AiAssistantAccess.load(env).limits(redis, RedisNamespace.PRODUCTION, env).offline()).isFalse();
        verifyNoInteractions(redis);
    }

    @Test
    @SuppressWarnings("unchecked")
    void displaysTheActualOfflineBudgetAndTheRedisWaitTime() {
        var redis = mock(StringRedisTemplate.class);
        var limits = AiAssistantAccess.local(Instant.EPOCH).limits(redis, RedisNamespace.LOCAL,
                new MockEnvironment().withProperty("reserve.ai.offline-only", "true"));
        when(redis.execute(any(RedisScript.class), anyList(), any(Object[].class)))
                .thenReturn(-100000009L, -40000009L, -50000009L);
        assertThatThrownBy(() -> limits.acquire(7, UUID.randomUUID()))
                .hasMessageContaining("1분에 8건").hasMessageContaining("9초");
        for (var reason : List.of(LocalAiFailure.Reason.LOCAL_MINUTE, LocalAiFailure.Reason.LOCAL_DAY)) {
            assertThatThrownBy(() -> limits.reserveLookup(7, UUID.randomUUID()))
                    .hasMessageContaining("24시간에 80건").hasMessageContaining("9초")
                    .isInstanceOfSatisfying(LocalAiFailure.class, failure -> assertThat(failure.reason()).isEqualTo(reason));
        }
    }

    @Test
    void executesSearchWithoutProviderAndNeverFallsThroughForUnknownText() {
        var stores = mock(StoreService.class);
        var mapper = new ObjectMapper();
        var mcp = new LocalAiMcp(stores, mock(SearchService.class), mock(ReservationService.class), mock(FavoriteService.class), mapper);
        var limits = mock(LocalAiTurnLimits.class);
        var model = mock(OpenAiStoreSearch.class);
        var controller = new LocalAiAssistantController(mcp, limits, model);
        var principal = mock(Member.class);
        when(principal.getId()).thenReturn(7L);
        when(principal.isAdmin()).thenReturn(true);
        when(limits.configured()).thenReturn(true);
        when(limits.offline()).thenReturn(true);
        when(limits.acquire(eq(7L), any())).thenReturn(() -> {});
        var scope = new StoreService.SearchScope(null, null, "서울");
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of()));
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        try {
            assertThat(controller.status().getBody().getData().providerName()).isNull();
            for (String text : List.of("서울 카페 찾아줘", "외부 모델에게 질문 전달")) {
                var id = UUID.randomUUID();
                var answer = controller.search(new LocalAiAssistantController.Turn(id, text, true, "medium", null, null));
                assertThat(answer.getBody().getData().message()).isNotBlank();
                verify(limits).reserveLookup(7, id);
            }
            verify(stores).searchStoresPaged(scope, "카페", "rating", 0, 5, null, null);
            verify(limits, never()).reserveProvider(anyLong(), any());
            verifyNoInteractions(model);
        } finally {
            SecurityContextHolder.clearContext();
            controller.close();
        }
    }
}
