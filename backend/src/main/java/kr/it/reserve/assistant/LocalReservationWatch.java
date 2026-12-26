package kr.it.reserve.assistant;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.reservation.dto.ReservationCreateRequest;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationConsentService.Proof;
import kr.it.reserve.store.entity.Store;
import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

final class LocalReservationWatch {
    enum State { IDLE, WAITING, SUBMITTING, PENDING, CONFIRMED, CANCELLED, EXPIRED, STOPPED, CHECK_RESULT }

    record Approval(@NotNull UUID id, @NotNull @Positive Long memberId, @NotNull @Positive Long storeId,
                    @NotBlank @Size(max = 36) String publicId, @NotBlank @Size(max = 150) String name,
                    @NotNull LocalDate date, @NotNull LocalTime from, @NotNull LocalTime until,
                    @Min(1) @Max(20) int guests, long expiresAt, @AssertTrue boolean applyOnceWithoutDeposit,
                    @Valid Proof legalConsent) {
        Instant deadline() {
            Instant end = date.atTime(until).atZone(ServiceTime.ZONE).toInstant();
            Instant expiry = Instant.ofEpochMilli(expiresAt);
            return expiry.isBefore(end) ? expiry : end;
        }

        void validate(long account, Instant now) {
            var today = now.atZone(ServiceTime.ZONE).toLocalDate();
            if (!applyOnceWithoutDeposit || memberId != account || id.version() != 4 || PublicId.path("", publicId) == null
                    || date.isBefore(today) || date.isAfter(today.plusDays(2)) || from.compareTo(until) >= 0
                    || from.getSecond() != 0 || until.getSecond() != 0 || from.getNano() != 0 || until.getNano() != 0
                    || guests < 1 || guests > 20 || !now.isBefore(deadline()) || expiresAt > now.plusSeconds(600).toEpochMilli()) {
                throw new BusinessException("자동 예약 조건을 다시 확인해 주세요.", HttpStatus.BAD_REQUEST);
            }
        }

        boolean eligible(Store store) {
            Integer capacity = store.getMaxCapacityPerSlot();
            return storeId.equals(store.getId()) && publicId.equals(store.getPublicId()) && name.equals(store.getName())
                    && !store.isDeleted() && !store.isSuspended() && store.isReservationEnabled()
                    && store.resolveBookingType() != Store.BookingType.DAY && Integer.valueOf(0).equals(store.getNoShowDeposit())
                    && (capacity == null || capacity <= 0 || guests <= capacity);
        }

        LocalTime firstAvailable(List<SlotAvailabilityResponse> slots, Instant now) {
            if (slots.size() > 1440) throw new IllegalArgumentException("Invalid slot count");
            var seen = new HashSet<LocalTime>();
            LocalTime first = null;
            for (var slot : slots) {
                var time = LocalTime.parse(slot.getTime());
                Integer remaining = slot.getRemainingCapacity();
                if (slot.getTime().length() != 5 || !seen.add(time) || remaining != null && remaining < 0) {
                    throw new IllegalArgumentException("Invalid reservation slot");
                }
                if (slot.isAvailable() && (remaining == null || remaining >= guests) && !time.isBefore(from)
                        && time.isBefore(until) && date.atTime(time).atZone(ServiceTime.ZONE).toInstant().isAfter(now)
                        && (first == null || time.isBefore(first))) first = time;
            }
            return first;
        }

        ReservationCreateRequest request(LocalTime time) {
            return new ReservationCreateRequest(storeId, date, time, guests, null, false, id.toString(), null, legalConsent, true);
        }

        State verify(ReservationResponse response, LocalTime time) {
            if (response == null || response.getId() == null || !memberId.equals(response.getMemberId())
                    || !storeId.equals(response.getStoreId()) || !publicId.equals(response.getStorePublicId())
                    || !date.equals(response.getReservationDate()) || !time.equals(response.getReservationTime())
                    || !Integer.valueOf(guests).equals(response.getGuestCount()) || !Integer.valueOf(0).equals(response.getDepositAmount())
                    || !Boolean.FALSE.equals(response.getDepositPaid())) return State.CHECK_RESULT;
            if ("CONFIRMED".equals(response.getStatus())) return State.CONFIRMED;
            return "PENDING".equals(response.getStatus()) ? State.PENDING : State.CHECK_RESULT;
        }
    }

    record View(State state, UUID id, String name, LocalDate date, LocalTime from, LocalTime until, int guests,
                long expiresAt, LocalTime time) {
        static View idle() { return new View(State.IDLE, null, null, null, null, null, 0, 0, null); }
    }

    final Approval approval;
    final String session;
    final String ip;
    final Long ownerId;
    private State state = State.WAITING;
    private LocalTime time;
    private boolean checking;
    private boolean reported;

    LocalReservationWatch(Approval approval, String session, String ip, Long ownerId) {
        this.approval = approval;
        this.session = session;
        this.ip = ip;
        this.ownerId = ownerId;
    }

    synchronized State state() { return state; }

    synchronized boolean beginCheck() {
        if (checking || state != State.WAITING) return false;
        checking = true;
        return true;
    }

    synchronized void endCheck() { checking = false; }

    synchronized State takeResult() {
        if (reported || state == State.WAITING || state == State.SUBMITTING) return null;
        reported = true;
        return state;
    }

    synchronized View view() {
        return new View(state, approval.id(), approval.name(), approval.date(), approval.from(), approval.until(),
                approval.guests(), approval.deadline().toEpochMilli(), time);
    }

    synchronized void stop(State reason) {
        if (state == State.WAITING) state = reason;
    }

    synchronized boolean claim(LocalTime slot, Instant now) {
        if (!now.isBefore(approval.deadline())) stop(State.EXPIRED);
        if (state != State.WAITING) return false;
        state = State.SUBMITTING;
        time = slot;
        return true;
    }

    synchronized void finish(State result) {
        if (state != State.SUBMITTING) return;
        state = switch (result) {
            case PENDING, CONFIRMED, STOPPED, EXPIRED -> result;
            case null, default -> State.CHECK_RESULT;
        };
    }
}
