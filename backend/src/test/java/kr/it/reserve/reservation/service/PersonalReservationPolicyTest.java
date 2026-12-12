package kr.it.reserve.reservation.service;

import kr.it.reserve.config.updates.EntityUpdates;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.reservation.util.QrCheckinTokenProvider;
import kr.it.reserve.store.entity.Store;
import org.junit.jupiter.api.Test;

import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PersonalReservationPolicyTest {
    private final Member owner = member(1L, Role.BUSINESS);
    private final Member customer = member(2L, Role.USER);
    private final Store space = Store.builder().owner(owner).personalRegistration(true).build();
    private final Reservation booking = Reservation.builder().id(3L).member(customer).store(space)
            .reservationDate(ServiceTime.today()).reservationTime(LocalTime.NOON)
            .status(Reservation.ReservationStatus.UNCONFIRMED).autoCompletionEnabled(true)
            .usageEndsAt(ServiceTime.now().minusMinutes(5)).build();

    @Test
    void onlyCustomerCanAccessBookingAndPrivateUpdatesEvenWhenOperatorIsNowBusiness() {
        assertThatCode(() -> ReservationAccess.participant(booking, customer)).doesNotThrowAnyException();
        assertThatThrownBy(() -> ReservationAccess.participant(booking, owner)).isInstanceOf(ReservationException.class);
        assertThatThrownBy(() -> ReservationAccess.owner(booking, owner)).isInstanceOf(ReservationException.class);

        var events = new ArrayList<EntityUpdates.Change>();
        var updates = new ReservationUpdates(new EntityUpdates(event -> events.add((EntityUpdates.Change) event)), (r, kind) -> {});
        updates.updated(booking);
        assertThat(events.getFirst().members()).containsExactly(customer.getId());
        booking.setStore(Store.builder().owner(owner).build());
        assertThatCode(() -> ReservationAccess.owner(booking, owner)).doesNotThrowAnyException();
        updates.updated(booking);
        assertThat(events.getLast().members()).containsExactlyInAnyOrder(customer.getId(), owner.getId());
    }

    @Test
    void endOfUseAllowsHistoryRemovalWithoutCertifyingAttendance() {
        assertThat(ReservationRemovalPolicy.finished(booking)).isTrue();
        var response = ReservationResponse.fromEntity(booking);
        assertThat(response.isPersonalRegistration()).isTrue();
        assertThat(response.isPersonalUseEnded()).isTrue();
        assertThat(response.getStatus()).isEqualTo("UNCONFIRMED");
        assertThat(response.getCheckedInAt()).isNull();
        booking.setUsageEndsAt(ServiceTime.now().plusMinutes(5));
        assertThat(ReservationRemovalPolicy.finished(booking)).isFalse();
        booking.setUsageEndsAt(ServiceTime.now().minusMinutes(5));
        booking.setDepositPaid(true);
        assertThat(ReservationRemovalPolicy.finished(booking)).isFalse();
        booking.setDepositPaid(false);
        booking.setStore(Store.builder().owner(owner).build());
        assertThat(ReservationRemovalPolicy.finished(booking)).isFalse();
    }

    @Test
    void personalSpaceDoesNotIssueAttendanceTokens() {
        var reservations = mock(ReservationRepository.class);
        var tokens = mock(QrCheckinTokenProvider.class);
        when(reservations.findById(booking.getId())).thenReturn(Optional.of(booking));
        var attendance = new ReservationAttendance(reservations, tokens, null, id -> {}, null);
        assertThatThrownBy(() -> attendance.generateQrCheckinToken(booking.getId(), customer))
                .isInstanceOf(ReservationException.class).hasMessageContaining("개인 공간");
        verifyNoInteractions(tokens);
    }

    private static Member member(Long id, Role role) {
        return Member.builder().id(id).role(role).name("예약 테스트").build();
    }
}
