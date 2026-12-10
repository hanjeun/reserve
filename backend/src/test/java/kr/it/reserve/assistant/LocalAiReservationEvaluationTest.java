package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.io.IOException;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class LocalAiReservationEvaluationTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long MEMBER_ID = 7;
    private final LocalDate today = ServiceTime.today();
    private final StoreService stores = mock(StoreService.class);
    private final ReservationService reservations = mock(ReservationService.class);
    private final LocalAiTurnLimits limits = mock(LocalAiTurnLimits.class);
    private final OpenAiStoreSearch model = mock(OpenAiStoreSearch.class);

    record Scenario(String id, Step turn, Step followUp, Step clarification) {
        @Override public String toString() { return id; }
    }
    record Step(String question, Expected expect) {}
    record Expected(String tool, List<Long> stores, Integer dayOffset, Integer guests, String time, List<String> times,
                    String notice, String source, String message, String action, String keyword) {}

    static Stream<Scenario> scenarios() throws IOException {
        try (var input = LocalAiReservationEvaluationTest.class.getResourceAsStream("/chat/ai/korean-reservation-eval.json")) {
            return Arrays.stream(JSON.readValue(input, Scenario[].class));
        }
    }

    @ParameterizedTest(name = "{index} {0}")
    @MethodSource("scenarios")
    void koreanReservationEvaluation(Scenario scenario) {
        var principal = Member.builder().id(MEMBER_ID).role(Role.ADMIN).build();
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        when(model.configured()).thenReturn(true);
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(eq(MEMBER_ID), any(UUID.class))).thenReturn(() -> {});
        doThrow(new AssertionError("The reservation question fell through to the model")).when(limits).reserveProvider(anyLong(), any(UUID.class));
        fixture();
        try (var mcp = spy(new LocalAiMcp(stores, mock(SearchService.class), reservations, mock(FavoriteService.class), JSON))) {
            var controller = new LocalAiAssistantController(mcp, limits, model);
            var result = evaluate(scenario.turn(), controller, mcp, null, null);
            if (scenario.followUp() == null) return;
            clearInvocations(mcp, model, reservations);
            var store = result.stores().getFirst();
            var previous = new PreviousTurn(scenario.turn().question(), store.name() + " · " + store.publicId(), true);
            var followUp = evaluate(scenario.followUp(), controller, mcp, result.searchContext(), previous);
            if (scenario.clarification() == null) return;
            clearInvocations(mcp, model, reservations);
            var conditions = followUp.searchContext() != null ? followUp.searchContext() : result.searchContext();
            evaluate(scenario.clarification(), controller, mcp, conditions,
                    new PreviousTurn(scenario.followUp().question(), followUp.message(), false));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private TurnResult evaluate(Step step, LocalAiAssistantController controller, LocalAiMcp mcp,
                                LocalAiSearchContext context, PreviousTurn previous) {
        var expected = step.expect();
        UUID id = UUID.randomUUID();
        var actual = controller.search(new Turn(id, step.question(), true, "medium", previous, null, context))
                .getBody().getData();
        verify(limits).reserveLookup(MEMBER_ID, id);
        verify(model).configured();
        verifyNoMoreInteractions(model);
        var calledTools = mockingDetails(mcp).getInvocations().stream()
                .filter(call -> "call".equals(call.getMethod().getName()) && call.getArguments().length == 7)
                .map(call -> call.getArgument(3, String.class)).toList();
        assertThat(calledTools).containsExactlyElementsOf(expected.tool() == null ? List.of() : List.of(expected.tool()));
        assertThat(actual.stores()).extracting(StoreMatch::publicId)
                .containsExactlyElementsOf(expected.stores().stream().map(LocalAiReservationEvaluationTest::publicId).toList());
        assertThat(actual.bookingDraft()).isNull();
        if (expected.action() == null) assertThat(actual.reservationAction()).isNull();
        else {
            assertThat(actual.privateData()).isTrue();
            assertThat(actual.reservationAction()).extracting(ReservationAction::kind, ReservationAction::keyword, ReservationAction::time)
                    .containsExactly(expected.action(), expected.keyword(), expected.time());
        }
        if (expected.notice() != null) assertThat(actual.message()).contains(expected.notice());
        if (expected.message() != null) assertThat(actual.message()).isEqualTo(expected.message());
        if (expected.source() != null) assertThat(actual.sources()).containsExactly(new HelpSource(expected.source(), PublicHelp.SOURCE));
        String date = expected.dayOffset() == null ? null : today.plusDays(expected.dayOffset()).toString();
        if (date != null) {
            assertThat(actual.searchContext()).isNotNull();
            assertThat(actual.searchContext().date()).isEqualTo(date);
            assertThat(actual.searchContext().fromTime()).isEqualTo(expected.time());
            assertThat(actual.searchContext().untilTime()).isEqualTo(expected.time());
        }
        if (expected.times() != null) {
            var storeAvailability = actual.stores().getFirst().availability();
            assertThat(storeAvailability.guests()).isEqualTo(expected.guests());
            assertThat(storeAvailability.times()).containsExactlyElementsOf(expected.times());
            assertThat(storeAvailability.available()).isEqualTo(!expected.times().isEmpty());
            verify(reservations).getAvailability(expected.stores().getFirst(), LocalDate.parse(date));
        }
        verifyNoMoreInteractions(reservations);
        return actual;
    }

    private void fixture() {
        var publicStores = List.of(
                store(61, "reserve", "서울 송파구", true), store(62, "RESERVE", "경기 안산시", false),
                store(63, "리저브", "서울 용산구", true), store(64, "모닝카페", "서울 성동구", true),
                store(65, "모닝카페", "서울 마포구", true));
        for (var store : publicStores) {
            when(stores.getStoreByPublicId(UUID.fromString(store.getPublicId()))).thenReturn(store);
        }
        when(stores.findPublicByExactName(anyString(), anyInt())).thenAnswer(call -> publicStores.stream()
                .filter(store -> store.getName().equalsIgnoreCase(call.getArgument(0))).limit(call.<Integer>getArgument(1)).toList());
        when(reservations.getAvailability(eq(61L), any(LocalDate.class))).thenReturn(
                List.of(new SlotAvailabilityResponse("11:00", true, 2), new SlotAvailabilityResponse("17:30", true, 4)));
        when(reservations.getAvailability(eq(63L), any(LocalDate.class))).thenReturn(
                List.of(new SlotAvailabilityResponse("14:30", true, 3), new SlotAvailabilityResponse("19:00", true, 4)));
    }

    private static StoreResponse store(long id, String name, String address, boolean enabled) {
        return StoreResponse.builder().id(id).publicId(publicId(id)).name(name).address(address).reservationEnabled(enabled).build();
    }

    private static String publicId(long id) {
        return "00000000-0000-4000-8000-%012x".formatted(id);
    }
}
