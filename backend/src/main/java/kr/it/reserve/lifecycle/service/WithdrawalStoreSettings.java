package kr.it.reserve.lifecycle.service;

import kr.it.reserve.store.entity.ServiceDomain;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.Store.BookingType;
import kr.it.reserve.store.entity.WaitingIntakeMode;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;

@Component
@RequiredArgsConstructor
public class WithdrawalStoreSettings {
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT);
    private final StoreRepository stores;

    public record Setup(ServiceDomain serviceDomain, BookingType bookingType, WaitingIntakeMode waitingIntakeMode,
            Boolean reservationEnabled, Integer maxCapacityPerSlot, Integer serviceDurationMinutes, Integer reservationSlotMinutes,
            Integer maxAdvanceBookingDays, Integer bookingDeadlineHours, String openTime, String closeTime,
            String breakStartTime, String breakEndTime, List<Integer> closedDays, List<String> sessionTimes) { }

    public List<Setup> closedStoreSettings(long memberId) {
        return stores.findByOwnerIdAndDeletedAtIsNotNullOrderByCreatedAtDesc(memberId).stream()
                .filter(store -> !store.isSuspended())
                .map(WithdrawalStoreSettings::setup)
                .toList();
    }

    private static Setup setup(Store store) {
        // 복구 자료에는 운영 설정만 사본으로 남긴다.
        return new Setup(store.resolveServiceDomain(), store.getBookingType(), store.getWaitingIntakeMode(),
                store.getReservationEnabled(), store.getMaxCapacityPerSlot(), store.getServiceDurationMinutes(),
                store.getReservationSlotMinutes(), store.getMaxAdvanceBookingDays(), store.getBookingDeadlineHours(),
                clock(store.getOpenTime()), clock(store.getCloseTime()), clock(store.getBreakStartTime()),
                clock(store.getBreakEndTime()), closedDays(store), sessionTimes(store));
    }

    private static String clock(LocalTime time) {
        return time == null ? null : CLOCK.format(time);
    }

    private static List<Integer> closedDays(Store store) {
        try { return store.getClosedDayList(); }
        catch (NumberFormatException invalidLegacyValue) { return List.of(); }
    }

    private static List<String> sessionTimes(Store store) {
        try { return store.getSessionTimeList().stream().map(WithdrawalStoreSettings::clock).toList(); }
        catch (DateTimeParseException invalidLegacyValue) { return List.of(); }
    }
}
