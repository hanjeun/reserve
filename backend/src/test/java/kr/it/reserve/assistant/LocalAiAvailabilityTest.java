package kr.it.reserve.assistant;

import kr.it.reserve.favorite.service.FavoriteService;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class LocalAiAvailabilityTest {
    private final StoreService stores = mock(StoreService.class);
    private final ReservationService reservations = mock(ReservationService.class);
    private final LocalAiMcp mcp = new LocalAiMcp(stores, mock(SearchService.class), reservations, mock(FavoriteService.class), new ObjectMapper());
    private final Member member = mock(Member.class);
    private final StoreService.SearchScope scope = new StoreService.SearchScope(null, null, "성수");
    private final LocalDate tomorrow = ServiceTime.today().plusDays(1);

    @AfterEach
    void close() { mcp.close(); }

    @Test
    void exactRequestedTimeDoesNotIncludeLaterSlotsOrReplaceAnIntentionalRange() {
        var cafe = store(1, "SLOT", true);
        when(stores.getStoreByPublicId(UUID.fromString(cafe.getPublicId()))).thenReturn(cafe);
        when(reservations.getAvailability(1L, tomorrow)).thenReturn(List.of(slot("19:30", false, 0), slot("20:00", true, 4)));
        var prior = new LocalAiSearchContext(cafe.getPublicId(), null, null, tomorrow.toString(), 2, null, null);
        var args = LocalAiAvailability.availabilityArgs("@selected", null, null, true);
        args.put("fromTime", "19:30");

        var exact = LocalAiAvailability.preserveExactTime("내일 오후 7시 반에 빈자리 확인해줄래요?", args);
        var after = LocalAiAvailability.preserveExactTime("내일 19:30 이후에 가능한 시간이 있을까요?", args);
        assertThat(exact).containsEntry("untilTime", "19:30");
        assertThat(after).isSameAs(args);
        assertThat(LocalAiAvailability.preserveExactTime("내일 19:30에서 21:00 사이요", args)).isSameAs(args);
        assertThat(LocalAiAvailability.preserveExactTime("내일 7시 반에 될까요?", args)).isSameAs(args);
        assertThat(LocalAiAvailability.preserveExactTime("내일 20:30에 될까요?", args)).isSameAs(args);

        var exactResult = mcp.call(member, null, prior, LocalAiMcp.AVAILABILITY, exact);
        var afterResult = mcp.call(member, null, prior, LocalAiMcp.AVAILABILITY, after);
        assertThat(exactResult.stores().getFirst().availability().available()).isFalse();
        assertThat(exactResult.searchContext().untilTime()).isEqualTo("19:30");
        assertThat(afterResult.stores().getFirst().availability().times()).containsExactly("20:00");
    }

    @Test
    void filtersPublicSlotsAndRechecksTheSelectedStoreForThree() {
        var one = store(1, "SLOT", true);
        var two = store(2, "SESSION", true);
        var phases = new ArrayList<String>();
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenAnswer(invocation -> {
            assertThat(phases).containsExactly(LocalAiMcp.AVAILABLE_STORES);
            return new PageImpl<>(List.of(one, two, store(3, "SLOT", true), store(4, "SLOT", false), store(5, "DAY", true)),
                    PageRequest.of(0, 5), 8);
        });
        when(reservations.getAvailability(1L, tomorrow)).thenAnswer(invocation -> {
            assertThat(phases).containsExactly(LocalAiMcp.AVAILABLE_STORES, LocalAiMcp.AVAILABILITY);
            return List.of(slot("17:59", true, 5), slot("18:00", true, 2), slot("18:30", false, 7),
                    slot("19:00", true, 1), slot("19:30", true, 0), slot("21:00", true, null), slot("21:01", true, 4), slot("18:00", true, 2));
        }).thenReturn(List.of(slot("18:00", true, 2), slot("19:15", true, 3)));
        when(reservations.getAvailability(2L, tomorrow)).thenReturn(List.of(slot("19:00", true, 2)));
        when(reservations.getAvailability(3L, tomorrow)).thenReturn(List.of(slot("20:00", false, 0)));
        var answer = mcp.call(member, null, null, LocalAiMcp.AVAILABLE_STORES, query(), phases::add, () -> {});

        assertThat(answer.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(one.getPublicId(), two.getPublicId());
        assertThat(answer.stores().getFirst().availability().times()).containsExactly("18:00", "21:00");
        assertThat(answer.stores().getLast().availability().times()).containsExactly("19:00");
        assertThat(answer.message()).contains("첫 5곳", "2명", "18:00–21:00").doesNotContain("평점순");
        assertThat(answer.searchContext()).isEqualTo(new LocalAiSearchContext(null, "카페", "성수", tomorrow.toString(), 2, "18:00", "21:00"));
        verify(reservations, never()).getAvailability(4L, tomorrow);
        verify(reservations, never()).getAvailability(5L, tomorrow);

        when(stores.getStoreByPublicId(UUID.fromString(one.getPublicId()))).thenReturn(one);
        var chosen = new LocalAiSearchContext(one.getPublicId(), "카페", "성수", tomorrow.toString(), 2, "18:00", "21:00");
        phases.clear();
        var followup = mcp.call(member, null, chosen, LocalAiMcp.AVAILABILITY, selected(3), phases::add, () -> {});
        assertThat(phases).containsExactly(LocalAiMcp.AVAILABILITY);
        assertThat(followup.stores().getFirst().availability().times()).containsExactly("19:15");
        assertThat(followup.searchContext()).isEqualTo(new LocalAiSearchContext(one.getPublicId(), "카페", "성수", tomorrow.toString(), 3, "18:00", "21:00"));
        verify(stores).getStoreByPublicId(UUID.fromString(one.getPublicId()));
        verify(reservations, times(2)).getAvailability(1L, tomorrow);
    }

    @Test
    void recommendsActualSameDaySlotsWithoutRequiringARegionOrCategory() {
        var today = ServiceTime.today();
        var open = store(1, "SLOT", true);
        var full = store(2, "SLOT", true);
        var disabled = store(3, "SLOT", false);
        var anywhere = new StoreService.SearchScope(null, null);
        when(stores.searchStoresPaged(anywhere, null, "rating", 0, 5, null, null))
                .thenReturn(new PageImpl<>(List.of(open, full, disabled)));
        when(reservations.getAvailability(1L, today)).thenReturn(List.of(slot("19:00", true, 1)));
        when(reservations.getAvailability(2L, today)).thenReturn(List.of(slot("19:00", false, 0)));

        var args = query();
        for (String key : List.of("region", "keyword", "guests", "period")) args.put(key, null);
        args.put("date", "today");
        var recommendation = mcp.call(member, null, null, LocalAiMcp.AVAILABLE_STORES, args);

        assertThat(recommendation.needsCondition()).isFalse();
        assertThat(recommendation.message()).contains("1명 기준", "19:00");
        assertThat(recommendation.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(open.getPublicId());
        assertThat(recommendation.searchContext()).isEqualTo(new LocalAiSearchContext(open.getPublicId(), null, null,
                today.toString(), null, null));

        args.put("date", null);
        args.put("reuseConditions", true);
        var followUp = mcp.call(member, null, recommendation.searchContext(), LocalAiMcp.AVAILABLE_STORES, args);
        assertThat(followUp).isEqualTo(recommendation);
        verify(reservations, times(2)).getAvailability(1L, today);
        verify(reservations, times(2)).getAvailability(2L, today);
        verifyNoMoreInteractions(reservations);
    }

    @Test
    void reusesOnlyRequestedListConditionsAndLimitsAnEmptyResultToTheCheckedPage() {
        var candidates = IntStream.rangeClosed(1, 5).mapToObj(i -> store(i, "SLOT", true)).toList();
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(candidates, PageRequest.of(0, 5), 7));
        var prior = new LocalAiSearchContext(null, "카페", "성수", tomorrow.toString(), 2, "18:00", "21:00");
        var args = query();
        for (String key : List.of("region", "keyword", "date", "period")) args.put(key, null);
        args.put("guests", 3);
        var missingDate = mcp.call(member, null, prior, LocalAiMcp.AVAILABLE_STORES, args);
        assertThat(missingDate.needsCondition()).isTrue();
        assertThat(missingDate.message()).contains("언제 방문");
        verifyNoInteractions(stores, reservations);

        args.put("reuseConditions", true);
        var answer = mcp.call(member, null, prior, LocalAiMcp.AVAILABLE_STORES, args);
        assertThat(answer.stores()).hasSize(5).allSatisfy(store -> {
            assertThat(store.availability().available()).isFalse();
            assertThat(store.availability().notice()).contains("이 날짜에");
        });
        assertThat(answer.searchContext()).isEqualTo(new LocalAiSearchContext(null, "카페", "성수", tomorrow.toString(), 3, "18:00", "21:00"));
        assertThat(answer.message()).contains("예약할 수 있는 시간이 없어요", "첫 5곳").doesNotContain("모든", "평점순");
        verify(reservations, times(5)).getAvailability(anyLong(), eq(tomorrow));
    }

    @Test
    void reportsADisabledNamedStoreAndCarriesAmbiguousStoreChoicesWithoutInventingADate() {
        var disabled = StoreResponse.builder().id(1L).publicId(UUID.randomUUID().toString()).name("리저브")
                .reservationEnabled(false).build();
        var one = StoreResponse.builder().id(2L).publicId(UUID.randomUUID().toString()).name("reserve").address("서울 양천구").build();
        var two = StoreResponse.builder().id(3L).publicId(UUID.randomUUID().toString()).name("RESERVE").address("경기 안산시").build();
        when(stores.searchStoresPaged("리저브", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(disabled)));
        when(stores.searchStoresPaged("reserve", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(one, two)));
        when(stores.getStoreByPublicId(UUID.fromString(one.getPublicId()))).thenReturn(one);
        var args = selected(2);
        args.put("store", "리저브");
        args.put("guests", null);

        var first = mcp.call(member, null, null, LocalAiMcp.AVAILABILITY, args);
        assertThat(first.message()).isEqualTo("리저브 가게는 현재 예약을 받지 않아요.");
        assertThat(first.stores()).extracting(LocalAiAssistantController.StoreMatch::publicId).containsExactly(disabled.getPublicId());
        assertThat(first.searchContext().date()).isNull();
        assertThat(first.searchContext().guests()).isNull();

        args.put("store", "reserve");
        args.put("reuseConditions", true);
        var followUp = mcp.call(member, null, first.searchContext(), LocalAiMcp.AVAILABILITY, args);
        assertThat(followUp.needsCondition()).isTrue();
        assertThat(followUp.stores()).extracting(LocalAiAssistantController.StoreMatch::address).containsExactly("서울 양천구", "경기 안산시");
        assertThat(followUp.searchContext()).isEqualTo(new LocalAiSearchContext(null, "reserve", null, null, null, null, null));
        verifyNoInteractions(reservations);

        args.put("store", "@selected");
        args.put("date", "tomorrow");
        args.put("guests", 2);
        var chosen = new LocalAiSearchContext(one.getPublicId(), "reserve", null, null, null, null, null);
        when(reservations.getAvailability(2L, tomorrow)).thenReturn(List.of(slot("19:00", true, 2)));
        var confirmed = mcp.call(member, null, chosen, LocalAiMcp.AVAILABILITY, args);
        assertThat(confirmed.stores().getFirst().availability().times()).containsExactly("19:00");
        assertThat(confirmed.searchContext().storePublicId()).isEqualTo(one.getPublicId());
        verify(reservations).getAvailability(2L, tomorrow);
    }

    @Test
    void showsOnlyActuallyAvailableTomorrowHintsWithoutChangingTheRequestedDate() {
        var today = tomorrow.minusDays(1);
        var one = store(1, "SLOT", true);
        var two = store(2, "SESSION", true);
        var disabled = store(3, "SLOT", false);
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(one, two, disabled)));
        when(reservations.getAvailability(1L, today)).thenReturn(List.of(slot("19:00", true, 1)));
        when(reservations.getAvailability(1L, tomorrow)).thenReturn(List.of(slot("19:30", true, 2), slot("20:30", true, 3)));
        when(reservations.getAvailability(2L, tomorrow)).thenReturn(List.of(slot("22:00", true, 4)));
        var args = query();
        args.put("date", "today");

        var result = mcp.call(member, null, null, LocalAiMcp.AVAILABLE_STORES, args);
        assertThat(result.message()).contains("내일(" + tomorrow + ")", one.getName() + " · 19:30, 20:30")
                .doesNotContain("22:00", two.getName(), disabled.getName());
        assertThat(result.stores()).extracting(card -> card.availability().notice())
                .containsExactly("이 시간대에 2명이 예약할 자리가 없어요.", "이 날짜에 예약할 수 있는 시간이 없어요.", "현재 예약을 받지 않아요.");
        assertThat(result.searchContext().date()).isEqualTo(today.toString());
        verify(reservations, never()).getAvailability(eq(3L), any());
    }

    @Test
    void honorsExplicitTimesDisplayLimitsAndDayBookingsWithoutFakeTimes() {
        var timed = store(1, "SESSION", true);
        var day = store(2, "DAY", true);
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(timed, day)));
        when(reservations.getAvailability(1L, tomorrow)).thenReturn(IntStream.rangeClosed(0, 15)
                .mapToObj(i -> slot("17:%02d".formatted(i), true, null)).toList());
        var args = query();
        args.put("fromTime", "17:02");
        args.put("untilTime", "17:14");
        var result = mcp.call(member, null, LocalAiMcp.AVAILABLE_STORES, args);
        assertThat(result.stores()).hasSize(1);
        var available = result.stores().getFirst().availability();
        assertThat(available.totalTimes()).isEqualTo(13);
        assertThat(available.times()).hasSize(12).startsWith("17:02").endsWith("17:13");
        verify(reservations, never()).getAvailability(2L, tomorrow);

        var chosen = new LocalAiSearchContext(day.getPublicId(), "카페", "성수", tomorrow.toString(), 2, "18:00", "21:00");
        when(stores.getStoreByPublicId(UUID.fromString(day.getPublicId()))).thenReturn(day);
        var phases = new ArrayList<String>();
        var constrained = mcp.call(member, null, chosen, LocalAiMcp.AVAILABILITY, selected(2), phases::add, () -> {});
        assertThat(phases).isEmpty();
        assertThat(constrained.message()).contains("날짜 단위");
        assertThat(constrained.stores().getFirst().availability().available()).isFalse();

        var allDay = selected(2);
        allDay.put("period", "any");
        when(reservations.getAvailability(2L, tomorrow)).thenReturn(List.of(slot("00:00", true, 4)));
        var whole = mcp.call(member, null, chosen, LocalAiMcp.AVAILABILITY, allDay, phases::add, () -> {});
        assertThat(whole.stores().getFirst().availability()).isEqualTo(new LocalAiAssistantController.StoreAvailability(
                tomorrow.toString(), 2, null, null, true, true, List.of(), 1, null));
        assertThat(whole.message()).doesNotContain("00:00");
        assertThat(phases).containsExactly(LocalAiMcp.AVAILABILITY);
    }

    @Test
    void rejectsInvalidPartyDatesAndIntervalsBeforeAnySearch() {
        var args = query();
        for (long count : List.of(0L, 21L, 4_294_967_297L)) {
            args.put("guests", count);
            assertThat(mcp.call(member, null, LocalAiMcp.AVAILABLE_STORES, args).message()).contains("1~20");
        }
        args.put("guests", 2);
        args.put("date", ServiceTime.today().minusDays(1).toString());
        assertThat(mcp.call(member, null, LocalAiMcp.AVAILABLE_STORES, args).needsCondition()).isTrue();
        args.put("date", "2099-02-30");
        assertThat(mcp.call(member, null, LocalAiMcp.AVAILABLE_STORES, args).needsCondition()).isTrue();
        args.put("date", "tomorrow");
        args.put("fromTime", "21:00");
        args.put("untilTime", "18:00");
        assertThat(mcp.call(member, null, LocalAiMcp.AVAILABLE_STORES, args).needsCondition()).isTrue();
        verifyNoInteractions(stores, reservations);
    }

    @Test
    void stopsBeforeConsultingAnotherStoresSlots() {
        var stopped = new AtomicBoolean();
        when(stores.searchStoresPaged(scope, "카페", "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(
                store(1, "SLOT", true), store(2, "SLOT", true))));
        when(reservations.getAvailability(1L, tomorrow)).thenAnswer(invocation -> {
            stopped.set(true);
            return List.of(slot("19:00", true, 4));
        });
        assertThatThrownBy(() -> mcp.call(member, null, null, LocalAiMcp.AVAILABLE_STORES, query(), ignored -> {}, () -> {
            if (stopped.get()) throw new BusinessException("중지했어요.", HttpStatus.CONFLICT);
        })).isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        verify(reservations, never()).getAvailability(2L, tomorrow);
    }

    private static StoreResponse store(long id, String type, boolean enabled) {
        return StoreResponse.builder().id(id).publicId(UUID.randomUUID().toString()).name("성수 카페 " + id)
                .address("서울 성동구 성수동").bookingType(type).reservationEnabled(enabled).build();
    }

    private static SlotAvailabilityResponse slot(String time, boolean available, Integer seats) {
        return new SlotAvailabilityResponse(time, available, seats);
    }

    private static Map<String, Object> query() {
        var args = new HashMap<String, Object>();
        args.put("keyword", "카페");
        args.put("region", "성수");
        args.put("date", "tomorrow");
        args.put("guests", 2);
        args.put("period", "evening");
        args.put("fromTime", null);
        args.put("untilTime", null);
        args.put("reuseConditions", false);
        return args;
    }

    private static Map<String, Object> selected(int guests) {
        var args = new HashMap<String, Object>();
        args.put("store", "@selected");
        args.put("date", null);
        args.put("guests", guests);
        args.put("fromTime", null);
        args.put("untilTime", null);
        args.put("period", null);
        return args;
    }
}
