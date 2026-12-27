package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalReservationWatch.Approval;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.jwt.repository.RefreshTokenRepository;
import kr.it.reserve.global.admission.ServiceAdmissionProperties;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.reservation.admission.AdmissionService;
import kr.it.reserve.reservation.protection.ReservationSubmissionProtection;
import kr.it.reserve.reservation.service.ReservationConsentService;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalTime;

@Service
@Conditional(AiAssistantAccess.LocalAutomation.class)
@RequiredArgsConstructor
class LocalReservationRunner {
    private final MemberRepository members;
    private final RefreshTokenRepository sessions;
    private final TokenProvider tokens;
    private final StoreRepository stores;
    private final ReservationService reservations;
    private final ReservationConsentService consents;
    private final AdmissionService admission;
    private final ServiceAdmissionProperties siteAdmission;
    private final ReservationSubmissionProtection protection;
    private final Clock clock = Clock.systemUTC();

    @Transactional(readOnly = true)
    public LocalReservationWatch prepare(Approval approval, String session, String ip) {
        if (!current(approval, session)) throw unavailable();
        var store = stores.findById(approval.storeId()).filter(approval::eligible).orElseThrow(LocalReservationRunner::unavailable);
        if (store.getOwner() == null || store.getOwner().isSuspended()) throw unavailable();
        consents.validate(store, approval.legalConsent());
        return new LocalReservationWatch(approval, session, ip, store.getOwner().getId());
    }

    @Transactional(readOnly = true)
    public LocalTime next(LocalReservationWatch watch) {
        var approval = watch.approval;
        if (!current(approval, watch.session)) throw unavailable();
        var store = stores.findById(approval.storeId()).filter(approval::eligible).orElseThrow(LocalReservationRunner::unavailable);
        if (store.getOwner() == null || !watch.ownerId.equals(store.getOwner().getId()) || store.getOwner().isSuspended()) {
            throw unavailable();
        }
        consents.validate(store, approval.legalConsent());
        return approval.firstAvailable(reservations.getAvailability(approval.storeId(), approval.date()), clock.instant());
    }

    // 입장권·추가 인증이 필요한 예약은 직접 신청 경로에서만 처리해요.
    boolean permitted(LocalReservationWatch watch, LocalTime slot) {
        var approval = watch.approval;
        return !siteAdmission.isEnabled() && admission.match(approval.storeId(), approval.date(), slot) == null
                && protection.check(approval.memberId(), watch.ip, approval.id().toString(), null) == null;
    }

    // 로그인 해제와 경합할 때도 회원 → 기기 → 가게 순서로 잠근 뒤 같은 트랜잭션에서 신청해요.
    @Transactional(isolation = Isolation.READ_COMMITTED, timeout = 30)
    public State apply(LocalReservationWatch watch, LocalTime time) {
        var approval = watch.approval;
        var member = members.findActiveByIdForUpdate(approval.memberId()).orElseThrow(LocalReservationRunner::unavailable);
        if (!member.isAdmin() || member.isSuspended() || !member.isTermsAgreed()
                || sessions.findBySessionIdForUpdate(watch.session, member.getId()).isEmpty()
                || !current(approval, watch.session)) return State.STOPPED;
        var store = stores.findByIdForUpdate(approval.storeId()).filter(approval::eligible).orElse(null);
        if (store == null || store.getOwner() == null || store.getOwner().isSuspended()
                || !watch.ownerId.equals(store.getOwner().getId())
                || !current(approval, watch.session)
                || admission.match(approval.storeId(), approval.date(), time) != null) return State.STOPPED;
        var now = clock.instant();
        if (time.isBefore(approval.from()) || !time.isBefore(approval.until()) || !now.isBefore(approval.deadline())
                || watch.state() != State.SUBMITTING) return State.EXPIRED;
        return approval.verify(reservations.createReservation(approval.request(time), member), time);
    }

    private boolean current(Approval approval, String session) {
        return !siteAdmission.isEnabled() && tokens.isDeviceSessionCurrent(session, approval.memberId());
    }

    static BusinessException unavailable() {
        return new BusinessException("자동 신청 조건을 확인할 수 없어요. 가게에서 직접 확인해 주세요.", HttpStatus.CONFLICT);
    }
}
