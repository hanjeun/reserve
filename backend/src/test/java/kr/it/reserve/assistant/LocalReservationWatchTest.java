package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalReservationWatch.Approval;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.jwt.entity.RefreshToken;
import kr.it.reserve.config.jwt.repository.RefreshTokenRepository;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.admission.ServiceAdmissionProperties;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.reservation.admission.AdmissionService;
import kr.it.reserve.reservation.dto.ReservationCreateRequest;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.protection.ReservationSubmissionProtection;
import kr.it.reserve.reservation.service.ReservationConsentService;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.event.StoreClosed;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.batch.infrastructure.support.transaction.ResourcelessTransactionManager;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.event.TransactionalEventListenerFactory;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class LocalReservationWatchTest {
    private final Clock clock = Clock.systemUTC();
    private final String publicId = UUID.randomUUID().toString();
    private final Member member = mock(Member.class);
    private final Member owner = mock(Member.class);
    private final MemberRepository members = mock(MemberRepository.class);
    private final StoreRepository stores = mock(StoreRepository.class);
    private final RefreshTokenRepository sessions = mock(RefreshTokenRepository.class);
    private final TokenProvider tokens = mock(TokenProvider.class);
    private final ReservationService reservations = mock(ReservationService.class);
    private final ReservationConsentService consents = mock(ReservationConsentService.class);
    private final ReservationSubmissionProtection protection = mock(ReservationSubmissionProtection.class);
    private final AdmissionService admission = mock(AdmissionService.class);
    private final ServiceAdmissionProperties gate = new ServiceAdmissionProperties();
    private final LocalReservationRunner runner = new LocalReservationRunner(members, sessions, tokens, stores, reservations,
            consents, admission, gate, protection);
    private final ScheduledExecutorService timer = mock(ScheduledExecutorService.class);
    private final RateLimiter limits = mock(RateLimiter.class);
    private final LocalReservationWatchController controller = new LocalReservationWatchController(runner, limits, clock, timer);
    private final Approval approval = approval(true, 2, 550);
    private final Store store = Store.builder().name("테스트 가게").owner(owner).publicId(publicId).id(9L).noShowDeposit(0).build();
    private final LocalReservationWatch watch = new LocalReservationWatch(approval, "test-device", "127.0.0.1", 2L);

    private Approval approval(boolean accepted, int guests, int seconds) {
        return new Approval(UUID.randomUUID(), 4L, 9L, publicId, "테스트 가게", ServiceTime.today().plusDays(1),
                LocalTime.of(19, 0), LocalTime.of(20, 0), guests, clock.instant().plusSeconds(seconds).toEpochMilli(),
                accepted, new ReservationConsentService.Proof(true, true, "test", "a".repeat(64)));
    }

    private void login(String session) {
        var auth = new UsernamePasswordAuthenticationToken(member, null, List.of());
        auth.setDetails(new SecurityUtil.OAuthAuthenticationDetails(null, "test", session));
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    @BeforeEach
    void setUp() {
        when(member.getId()).thenReturn(4L);
        when(owner.getId()).thenReturn(2L);
        when(member.isAdmin()).thenReturn(true);
        when(member.isTermsAgreed()).thenReturn(true);
        when(members.findActiveByIdForUpdate(4L)).thenReturn(Optional.of(member));
        when(sessions.findBySessionIdForUpdate("test-device", 4L)).thenReturn(Optional.of(mock(RefreshToken.class)));
        when(tokens.isDeviceSessionCurrent("test-device", 4L)).thenReturn(true);
        when(stores.findById(9L)).thenReturn(Optional.of(store));
        when(stores.findByIdForUpdate(9L)).thenReturn(Optional.of(store));
        when(limits.tryConsume(anyString(), any())).thenReturn(true);
        when(reservations.getAvailability(9L, approval.date())).thenReturn(List.of(
                new SlotAvailabilityResponse("20:00", true, null), new SlotAvailabilityResponse("19:45", true, 3),
                new SlotAvailabilityResponse("19:15", true, 1), new SlotAvailabilityResponse("19:30", true, 2)));
        login("test-device");
    }

    @AfterEach
    void clear() { SecurityContextHolder.clearContext(); controller.shutdown(); }

    @Test
    void onlyOfflineLocalProfileCanRegisterAutomation() {
        var context = new ApplicationContextRunner().withUserConfiguration(LocalReservationWatchController.class)
                .withBean(LocalReservationRunner.class, () -> runner).withBean(RateLimiter.class, () -> limits)
                .withPropertyValues("reserve.ai.enabled=true", "reserve.ai.pilot.enabled=true");
        var local = context.withPropertyValues("spring.profiles.active=local");
        local.run(app -> assertThat(app).doesNotHaveBean(LocalReservationWatchController.class));
        local.withPropertyValues("reserve.ai.offline-only=true").run(app -> assertThat(app).hasSingleBean(LocalReservationWatchController.class));
        for (String profile : List.of("prod", "green", "blue", "local,prod", "local,blue")) {
            context.withPropertyValues("spring.profiles.active=" + profile, "reserve.ai.offline-only=true")
                    .run(app -> assertThat(app).doesNotHaveBean(LocalReservationWatchController.class));
        }
    }

    @Test
    void rejectsMissingGrantWrongAccountExpiredOrOverlongWindow() {
        for (var invalid : List.of(approval(false, 1, 5), approval(true, 21, 5), approval(true, 1, -1), approval(true, 1, 610))) {
            assertThatThrownBy(() -> invalid.validate(4, clock.instant())).isInstanceOf(BusinessException.class);
        }
        assertThatThrownBy(() -> approval.validate(3, clock.instant())).isInstanceOf(BusinessException.class);
        when(member.isAdmin()).thenReturn(false);
        assertThatThrownBy(() -> controller.start(approval, new MockHttpServletRequest())).isInstanceOf(BusinessException.class);
        verifyNoInteractions(reservations);
    }

    @Test
    void registrationAndCancellationAreSessionScopedAndIdempotent() {
        var request = new MockHttpServletRequest();
        var first = controller.start(approval, request).getBody().getData();
        assertThat(first.state()).isEqualTo(State.WAITING);
        assertThat(controller.start(approval, request).getBody().getData()).isEqualTo(first);
        assertThatThrownBy(() -> controller.start(approval(true, 3, 480), request)).isInstanceOf(BusinessException.class);
        login("different");
        assertThat(controller.status().getBody().getData().state()).isEqualTo(State.IDLE);
        assertThatThrownBy(() -> controller.cancel(approval.id())).isInstanceOf(BusinessException.class);
        login("test-device");
        assertThat(controller.cancel(approval.id()).getBody().getData().state()).isEqualTo(State.CANCELLED);
        assertThat(controller.start(approval, request).getBody().getData().state()).isEqualTo(State.CANCELLED);
        verify(timer).schedule(any(Runnable.class), eq(0L), eq(TimeUnit.SECONDS));
        verifyNoInteractions(reservations);
    }

    @Test
    void schedulerRejectionRestoresThePriorViewAndAllowsAnUnstartedRequestToBeRetried() {
        controller.register(watch);
        var previous = controller.cancel(approval.id()).getBody().getData();
        var next = approval(true, 2, 300);
        var cleanup = mock(ScheduledFuture.class);
        doReturn(cleanup).when(timer).schedule(any(Runnable.class), eq(20L), eq(TimeUnit.MINUTES));
        doThrow(new RejectedExecutionException()).doReturn(null).when(timer)
                .schedule(any(Runnable.class), eq(0L), eq(TimeUnit.SECONDS));
        var request = new MockHttpServletRequest();
        assertThatThrownBy(() -> controller.start(next, request)).isInstanceOf(BusinessException.class);
        verify(cleanup).cancel(false);
        assertThat(controller.status().getBody().getData()).isEqualTo(previous);
        assertThat(controller.start(next, request).getBody().getData().state()).isEqualTo(State.WAITING);
        controller.shutdown();
        assertThat(controller.status().getBody().getData().state()).isEqualTo(State.IDLE);
        assertThatThrownBy(() -> controller.register(watch)).isInstanceOf(BusinessException.class);
        verifyNoInteractions(reservations);
    }

    @Test
    void onlyCommittedClosureOrWithdrawalOfTheParticipantsStopsAnActiveWatch() {
        var tx = new TransactionTemplate(new ResourcelessTransactionManager());
        new ApplicationContextRunner().withBean(TransactionalEventListenerFactory.class)
                .withPropertyValues("spring.profiles.active=local", "reserve.ai.enabled=true",
                        "reserve.ai.pilot.enabled=true", "reserve.ai.offline-only=true")
                .withBean(LocalReservationWatchController.class, () -> controller).run(context -> {
                    controller.register(watch);
                    tx.executeWithoutResult(status -> {
                        context.publishEvent(new StoreClosed(9L));
                        context.publishEvent(new MemberWithdrawn(4L));
                        assertThat(watch.state()).isEqualTo(State.WAITING);
                        status.setRollbackOnly();
                    });
                    tx.executeWithoutResult(status -> {
                        context.publishEvent(new StoreClosed(88L));
                        context.publishEvent(new MemberWithdrawn(88L));
                    });
                    assertThat(watch.state()).isEqualTo(State.WAITING);
                    tx.executeWithoutResult(status -> context.publishEvent(new StoreClosed(9L)));
                    assertThat(watch.state()).isEqualTo(State.STOPPED);
                    for (long id : List.of(2L, 4L)) {
                        var active = new LocalReservationWatch(approval(true, 2, 300), "test-device", "127.0.0.1", 2L);
                        controller.register(active);
                        tx.executeWithoutResult(status -> context.publishEvent(new MemberWithdrawn(id)));
                        assertThat(active.state()).isEqualTo(State.STOPPED);
                        controller.check(active);
                    }
                    verifyNoInteractions(reservations);
                });
    }

    @Test
    void repeatsOnlyTheReadOnLockFailureAndValidatesConsentEachTime() {
        when(reservations.getAvailability(9L, approval.date())).thenThrow(new CannotAcquireLockException("busy"))
                .thenReturn(List.of(new SlotAvailabilityResponse("19:00", true)));
        when(reservations.createReservation(any(), eq(member))).thenThrow(new CannotAcquireLockException("commit"));
        controller.check(watch);
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.CHECK_RESULT);
        verify(reservations, times(2)).getAvailability(9L, approval.date());
        verify(consents, times(2)).validate(store, approval.legalConsent());
        verify(protection).check(4, "127.0.0.1", approval.id().toString(), null);
        verify(reservations).createReservation(any(), eq(member));
    }

    @Test
    void preventsASecondReadWhenTheUserCancelsOrTheSessionExpires() {
        controller.register(watch);
        when(reservations.getAvailability(9L, approval.date())).thenAnswer(invocation -> {
            controller.cancel(approval.id());
            throw new CannotAcquireLockException("busy");
        });
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.CANCELLED);
        verify(reservations).getAvailability(9L, approval.date());

        var another = new LocalReservationWatch(approval(true, 2, 300), "test-device", "127.0.0.1", 2L);
        when(tokens.isDeviceSessionCurrent("test-device", 4L)).thenReturn(true, false);
        doThrow(new CannotAcquireLockException("busy")).when(reservations).getAvailability(9L, another.approval.date());
        controller.check(another);
        assertThat(another.state()).isEqualTo(State.STOPPED);
        verify(reservations, times(2)).getAvailability(9L, approval.date());
        verifyNoInteractions(protection);
    }

    @Test
    void stopsIfTheOwnerWasSuspendedWhileTakingTheFinalLock() {
        when(owner.isSuspended()).thenReturn(false, true);
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.STOPPED);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void noVacancySchedulesAnotherCheckButCancellationDuringLookupWins() {
        when(reservations.getAvailability(9L, approval.date())).thenReturn(List.of())
                .thenAnswer(invocation -> { watch.stop(State.CANCELLED); return List.of(new SlotAvailabilityResponse("19:00", true)); });
        controller.check(watch);
        verify(timer).schedule(any(Runnable.class), eq(30_000L), eq(TimeUnit.MILLISECONDS));
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.CANCELLED);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void appliesOnlyOnceWithBoundConsentExactEarliestTimeAndNoPayment() {
        when(reservations.createReservation(any(), eq(member))).thenReturn(ReservationResponse.builder().id(40L)
                .memberId(4L).storePublicId(publicId).storeId(9L).depositAmount(0).depositPaid(false)
                .reservationTime(LocalTime.of(19, 30)).reservationDate(approval.date()).guestCount(2).status("PENDING").build());
        controller.check(watch);
        controller.check(watch);
        watch.stop(State.CANCELLED);
        assertThat(watch.state()).isEqualTo(State.PENDING);
        var body = org.mockito.ArgumentCaptor.forClass(ReservationCreateRequest.class);
        verify(reservations).createReservation(body.capture(), eq(member));
        assertThat(body.getValue()).usingRecursiveComparison().isEqualTo(approval.request(LocalTime.of(19, 30)));
        assertThat(body.getValue().getZeroDepositOnly()).isTrue();
        assertThat(body.getValue().getSkipPayment()).isFalse();
        assertThat(body.getValue().getLegalConsent()).isEqualTo(approval.legalConsent());
        verify(protection).check(4, "127.0.0.1", approval.id().toString(), null);
    }

    @Test
    void stopsOnRevokedDeviceDuringFinalLock() {
        when(tokens.isDeviceSessionCurrent("test-device", 4L)).thenReturn(true, false);
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.STOPPED);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void expiredClaimCannotStartAndRepeatCannotSubmit() {
        assertThat(watch.claim(LocalTime.NOON, approval.deadline())).isFalse();
        assertThat(watch.state()).isEqualTo(State.EXPIRED);
        assertThat(watch.claim(LocalTime.NOON, clock.instant())).isFalse();
    }

    @Test
    void sessionExpiryWhileWaitingForStoreLockStopsSubmission() {
        when(tokens.isDeviceSessionCurrent("test-device", 4L)).thenReturn(true, true, false);
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.STOPPED);
        verify(stores).findByIdForUpdate(9L);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void stopsForChangedDepositAtStoreLockAndNeverCharges() {
        when(stores.findByIdForUpdate(9L)).thenAnswer(invocation -> { store.setNoShowDeposit(1000); return Optional.of(store); });
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.STOPPED);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void neverSkipsSiteAdmissionOrChallenges() {
        gate.setEnabled(true);
        assertThatThrownBy(() -> runner.prepare(approval, "test-device", "127.0.0.1")).isInstanceOf(BusinessException.class);
        gate.setEnabled(false);
        when(protection.check(anyLong(), anyString(), anyString(), isNull()))
                .thenReturn(new ReservationSubmissionProtection.Challenge("test", "", "", ""));
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.STOPPED);
        verify(reservations, never()).createReservation(any(), any());
    }

    @Test
    void missingOutcomeNeverRetriesOrReportsSuccess() {
        when(reservations.createReservation(any(ReservationCreateRequest.class), any(Member.class)))
                .thenThrow(new IllegalStateException("Unknown result"));
        controller.check(watch);
        controller.check(watch);
        assertThat(watch.state()).isEqualTo(State.CHECK_RESULT);
        verify(reservations).createReservation(any(), any());
    }
}
