package kr.it.reserve.assistant;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;
import static org.assertj.core.api.Assertions.assertThat;

class LocalAiBookingTest {
    private static final LocalDate TODAY = LocalDate.of(2030, 1, 7);
    private static final String ID = UUID.randomUUID().toString();
    private static final String OTHER = UUID.randomUUID().toString();
    private static final LocalAiSearchContext SELECTED = new LocalAiSearchContext(ID, null, null, "2030-01-08", 2, null);
    private static final PreviousTurn CHOICES = new PreviousTurn("두 명 가능한 곳", "예약 가능 시간을 조회했어요.\n가게 · " + ID
            + "\n가게 · " + OTHER, true);

    @ParameterizedTest
    @ValueSource(strings = {"1명", "한 명이요", "1명 내일 7시 반 reserve로", "네, 한 명이요", "1명이요"})
    void carriesTheMissingPartyForwardAndChecksBothPeriods(String response) {
        String initial = "내일 reserve에 7시 반으로 예약해줘";
        var first = LocalAiBooking.route(turn(initial, null, null), TODAY, name -> null,
                args -> { throw new AssertionError("Missing guests"); }).get();
        assertThat(first.message()).contains("몇 명").doesNotContain("가게와 날짜");
        assertThat(first.searchContext().fromTime()).isEqualTo("07:30");
        var reply = turn(response, new PreviousTurn(initial, first.message()), first.searchContext());
        var next = LocalAiBooking.route(reply, TODAY, name -> "reserve".equals(name) ? ID : null, args -> {
            assertThat(args).containsEntry("guests", 1).containsEntry("date", "2030-01-08")
                    .containsEntry("fromTime", "07:30").containsEntry("untilTime", "19:30");
            return available(args, ID, "19:30");
        }).get();
        assertThat(next.bookingDraft().time()).isEqualTo("19:30");
        assertThat(next.message()).contains("신청할까요");
    }

    @Test
    void asksAboutAnUnclearMinuteAndNeverBooksFromAnUnrelatedReply() {
        var prompt = LocalAiBooking.route(turn("내일 reserve에 7시 반으로 예약해줘", null, null), TODAY,
                name -> null, args -> null).get();
        var prior = new PreviousTurn("예약", prompt.message());
        var typo = turn("1명 내일 7시 밭", prior, prompt.searchContext());
        var clarification = LocalAiBooking.route(typo, TODAY, name -> null, args -> null).get();
        assertThat(clarification.bookingDraft()).isNull();
        assertThat(clarification.message()).contains("오전", "오후");
        var continued = turn("오후", new PreviousTurn(typo.question(), clarification.message()), clarification.searchContext());
        var draft = LocalAiBooking.route(continued, TODAY, name -> ID, args -> available(args, ID, "19:30")).get();
        assertThat(draft.bookingDraft().guests()).isOne();
        assertThat(draft.bookingDraft().time()).isEqualTo("19:30");
        assertThat(LocalAiBooking.route(turn("1명", null, prompt.searchContext()), TODAY, name -> ID, args -> null)).isNull();
        assertThat(LocalAiBooking.route(turn("1명", prior, null), TODAY, name -> ID, args -> null)).isNull();
    }

    @Test
    void defersStoreLookupAndChecksSpokenDateTimeAndPartyBeforeOfferingADraft() {
        var route = LocalAiBooking.route(turn("리저브 다음 주 수요일 저녁 일곱 시 반 두 명 예약해 줘", null, null),
                TODAY, name -> {
                    assertThat(name).isEqualTo("리저브");
                    return ID;
                }, args -> {
                    assertThat(args).containsEntry("store", ID).containsEntry("date", "2030-01-16")
                            .containsEntry("guests", 2).containsEntry("fromTime", "19:30").containsEntry("untilTime", "19:30");
                    return available(args, ID, "19:30");
                });
        assertThat(route.get().bookingDraft().time()).isEqualTo("19:30");
        var terms = LocalAiBookingTerms.parse(LocalAiBookingTerms.normalized("네 명 모레 정오 리저브"), TODAY);
        assertThat(terms.guests()).isEqualTo(4);
        assertThat(terms.date()).isEqualTo("2030-01-09");
        assertThat(terms.time()).isEqualTo("12:00");
        assertThat(terms.store()).isEqualTo("리저브");
    }

    @Test
    void questionsAndPartyChangesOnlyReadAvailability() {
        var answer = LocalAiBooking.route(turn("리저브 다음주 월요일 저녁 일곱시 두명 예약 가능해?", null, null), TODAY,
                name -> ID, args -> available(args, ID, "19:00")).get();
        assertThat(answer.bookingDraft()).isNull();
        var changed = selected("그럼 세 명이면?", args -> {
            assertThat(args).containsEntry("store", "@selected").containsEntry("guests", 3);
            return available(args, ID, "11:00");
        });
        assertThat(changed.bookingDraft()).isNull();
        assertThat(changed.searchContext().guests()).isEqualTo(3);
    }

    @Test
    void acceptsPoliteBookingRequestsOnlyAtTheEnd() {
        assertThat(LocalAiBooking.requestedTime("오후 2시로 예약 부탁합니다")).isNotNull();
        assertThat(LocalAiBooking.requestedTime("오후 2시로 예약 부탁합니다 취소해주세요")).isNull();
    }

    @Test
    void disambiguatesTwoPeriodsThenRechecksTheSelectedSlot() {
        var first = selected("두 시로 예약해주세요", args -> available(args, ID, "02:00", "14:00"));
        assertThat(first.bookingDraft()).isNull();
        assertThat(first.message()).contains("오전", "오후");
        var next = turn("오후요", new PreviousTurn("두 시로 예약해주세요", first.message()), first.searchContext());
        var result = LocalAiBooking.route(next, TODAY, name -> null, args -> {
            assertThat(args).containsEntry("store", "@selected").containsEntry("date", "2030-01-08")
                    .containsEntry("guests", 2).containsEntry("fromTime", "14:00").containsEntry("untilTime", "14:00");
            return available(args, ID, "14:00");
        }).get();
        assertThat(result.bookingDraft().time()).isEqualTo("14:00");
        assertThat(LocalAiBooking.route(next, TODAY, name -> null, args -> available(args, ID)).get().bookingDraft()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"두 번째 가게", "둘째", "2번으로", "2번째 매장"})
    void rechecksTheDisplayedPublicIdWithoutPickingThePreviousStoreByDefault(String text) {
        var result = selected(text, args -> {
            assertThat(args).containsEntry("store", OTHER).containsEntry("date", SELECTED.date()).containsEntry("guests", 2);
            return available(args, OTHER, "19:00");
        });
        assertThat(result.searchContext().storePublicId()).isEqualTo(OTHER);
        assertThat(result.bookingDraft()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"세 번째 가게", "0번", "자리 나면 내일 두 명 오후 두 시 예약해줘", "예약하지 마",
            "내 예약 취소하지 마", "예약 취소?", "예약 두 시로 변경해줘", "예약 21명으로 변경해줘", "친구 예약 취소해줘",
            "리저브 모레 내일 오후 두 시 두 명 예약해줘", "리저브 내일 오전 13시 두 명 예약해줘",
            "리저브 내일 오후 4시 예약해줘", "리저브 내일 14시 2명 3명 예약해줘"})
    void refusesAmbiguousNegativeConditionalOrInvalidRequestsWithoutLookups(String question) {
        var result = selected(question, args -> { throw new AssertionError("Unexpected lookup"); });
        assertThat(result.bookingDraft()).isNull();
        assertThat(result.reservationAction()).isNull();
        assertThat(result.message()).isNotBlank();
    }

    @Test
    void rejectsChangedStoreOrInvalidPartyAndRequiresAnExplicitManagementRequest() {
        assertThat(LocalAiSearchContext.previousStore(new PreviousTurn("목록", "가게 · " + ID + "\n다른 가게 · " + ID), 2)).isNull();
        assertThat(LocalAiSearchContext.previousStore(new PreviousTurn("목록", "가게 · 잘림\n다른 가게 · " + ID), 1)).isNull();
        assertThat(LocalAiBooking.manage("내 예약을 두 명으로 바꿔줘").guests()).isEqualTo(2);
        assertThat(LocalAiBooking.manage("제 예약 취소해 주세요").kind()).isEqualTo("CANCEL");
        assertThat(LocalAiBooking.manage("내 예약 취소할 수 있나요?")).isNull();
        assertThat(LocalAiBooking.manage("내 예약을 오후 세 시 반으로 변경해 줘").time()).isEqualTo("15:30");
        var wrong = available(Map.of("date", SELECTED.date(), "guests", 3), ID, "19:00");
        assertThat(LocalAiBooking.prepare(wrong, SELECTED, "19:00").bookingDraft()).isNull();
    }

    @Test
    void recommendsAnOpenTimeAndWaitsForTheActualParty() {
        var request = turn("가게랑 시간 다 알아서 예약해줘", null, null);
        assertThat(AssistantGuidance.recommendation(request)).containsEntry("date", "tomorrow");
        var args = Map.<String, Object>of("date", SELECTED.date(), "guests", 1);
        var closed = available(args, OTHER);
        var open = available(args, ID, "17:00", "19:30");
        var options = new TurnResult(false, List.of(closed.stores().getFirst(), open.stores().getFirst()), List.of(), "목록");
        var pick = AssistantGuidance.recommend(request, options);
        assertThat(pick.message()).contains("17:00", "몇 명");
        assertThat(pick.bookingDraft()).isNull();
        assertThat(pick.searchContext().storePublicId()).isEqualTo(ID);
        assertThat(pick.searchContext().guests()).isNull();
        assertThat(AssistantGuidance.recommend(request, closed)).isSameAs(closed);
        var shown = new PreviousTurn(request.question(), "예약 가능 시간을 조회했어요.\n가게 · " + OTHER + "\n가게 · " + ID, true);
        var follow = turn("네가 해줘", shown, pick.searchContext());
        assertThat(AssistantGuidance.recommendation(follow)).isNull();
        var repeat = LocalAiBooking.route(follow, TODAY, name -> null, ignored -> { throw new AssertionError(); }).get();
        assertThat(repeat.message()).contains("인원만", "아직 신청하지");
        var party = new PreviousTurn(follow.question(), repeat.message());
        for (var prior : List.of(shown, party)) {
            var answer = LocalAiBooking.route(turn("두 명", prior, pick.searchContext()), TODAY, name -> null, lookup -> {
                assertThat(lookup).containsEntry("fromTime", "17:00").containsEntry("guests", 2);
                return available(lookup, ID, "17:00");
            }).get();
            assertThat(answer.bookingDraft().guests()).isEqualTo(2);
        }
        var sold = LocalAiBooking.route(turn("2명", shown, pick.searchContext()), TODAY, name -> null,
                lookup -> available(lookup, ID)).get();
        assertThat(sold.bookingDraft()).isNull();
        assertThat(AssistantGuidance.recommendation(turn("알아서 예약해줘 취소표가 나오면", null, null))).isNull();
    }

    @Test
    void prefersNoDepositWithoutChangingTheListOrConcealingARequiredDeposit() {
        var args = Map.<String, Object>of("date", SELECTED.date(), "guests", 1);
        var open = available(args, ID, "09:00");
        var paid = new StoreMatch(OTHER, "유료", "", null, open.stores().getFirst().availability(), true, 1000);
        var request = turn("알아서 예약해줘", null, null);
        var options = new TurnResult(false, List.of(paid, open.stores().getFirst()), List.of(), "조회");
        var picked = AssistantGuidance.recommend(request, options);
        assertThat(picked.message()).contains("예약금 없음");
        assertThat(picked.searchContext().storePublicId()).isEqualTo(ID);
        assertThat(picked.stores()).isEqualTo(options.stores());
        var only = AssistantGuidance.recommend(request, new TurnResult(false, List.of(paid), List.of(), "조회"));
        assertThat(only.message()).contains("예약금 1,000원");
        assertThat(only.bookingDraft()).isNull();
    }

    @Test
    void readsAVacancyByNumberAndDateWithoutRequestingABooking() {
        var result = selected("첫 번째 가게 내일 2명", args -> {
            assertThat(args).containsEntry("store", ID).containsEntry("guests", 2).containsEntry("date", SELECTED.date());
            return available(args, ID, "18:00");
        });
        assertThat(result.stores()).hasSize(1);
        assertThat(result.bookingDraft()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "주말 오후에 자리 잡아줘. 아니다, 아직 일행이랑 얘기 중이야. 신청하지 마.",
            "내일 오후 3시 두 명 예약해줘요. 아, 아직 접수하지 마세요",
            "거기 자리를 잡아줘. 아니 신청은 하지 말아 줘"
    })
    void stopsBeforeOpeningAnyStoreWhenTheUserChangesTheirMind(String question) {
        var answer = LocalAiBooking.route(turn(question, null, null), TODAY,
                name -> { throw new AssertionError("Unexpected store resolution"); },
                args -> { throw new AssertionError("Unexpected lookup"); }).get();
        assertThat(answer.message()).contains("신청하지 않았어요");
        assertThat(answer.bookingDraft()).isNull();
        assertThat(answer.reservationAction()).isNull();
        assertThat(answer.searchContext()).isNull();
    }

    private static TurnResult selected(String question, Function<Map<String, Object>, TurnResult> lookup) {
        return LocalAiBooking.route(turn(question, CHOICES, SELECTED), TODAY,
                name -> { throw new AssertionError("Unexpected store lookup"); }, lookup).get();
    }

    private static Turn turn(String text, PreviousTurn previous, LocalAiSearchContext context) {
        return new Turn(UUID.randomUUID(), text, true, "medium", previous, null, context);
    }

    private static TurnResult available(Map<String, Object> args, String id, String... times) {
        var context = new LocalAiSearchContext(id, null, null, (String) args.get("date"), (Integer) args.get("guests"),
                (String) args.get("fromTime"), (String) args.get("untilTime"));
        var slots = new StoreAvailability(context.date(), context.guests(), context.fromTime(), context.untilTime(),
                false, times.length > 0, List.of(times), times.length, null);
        return new TurnResult(false, List.of(new StoreMatch(id, "가게", "", null, slots, false)), List.of(), "조회")
                .withSearchContext(context);
    }
}
