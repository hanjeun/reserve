package kr.it.reserve.assistant;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationRegistry;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import kr.it.reserve.assistant.LocalReservationWatch.Approval;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.assistant.LocalReservationWatch.View;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.store.event.StoreClosed;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.event.EventListener;
import org.springframework.core.retry.RetryPolicy;
import org.springframework.core.retry.RetryTemplate;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

@RestController
@Conditional(AiAssistantAccess.LocalAutomation.class)
@RequestMapping("/api/ai/reservation-watch")
class LocalReservationWatchController {
    private static final Logger LOG = LoggerFactory.getLogger(LocalReservationWatchController.class);
    private final RetryTemplate lookup = new RetryTemplate(RetryPolicy.builder().maxRetries(1)
            .delay(Duration.ofMillis(25)).includes(CannotAcquireLockException.class).build());
    private final LocalReservationRunner runner;
    private final RateLimiter limits;
    private final Clock clock;
    private final ScheduledExecutorService timer;
    private final ObservationRegistry observations;
    private final ApplicationEventPublisher events;
    private final LocalWatchTelemetry telemetry;
    private final Map<Long, LocalReservationWatch> watches = new HashMap<>();
    private final Map<UUID, Instant> used = new HashMap<>();
    private boolean closed;

    record Result(State state) {}

    @Autowired
    LocalReservationWatchController(LocalReservationRunner runner, RateLimiter limits, ObjectProvider<ObservationRegistry> registry,
                                    ApplicationEventPublisher events, ObjectProvider<LocalWatchTelemetry> telemetry) {
        this(runner, limits, Clock.systemUTC(), Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("local-reservation-watch").daemon().inheritInheritableThreadLocals(false).factory()),
                registry.getIfUnique(() -> ObservationRegistry.NOOP), events, telemetry.getIfUnique());
    }

    LocalReservationWatchController(LocalReservationRunner runner, RateLimiter limits, Clock clock, ScheduledExecutorService timer) {
        this(runner, limits, clock, timer, ObservationRegistry.NOOP);
    }

    LocalReservationWatchController(LocalReservationRunner runner, RateLimiter limits, Clock clock,
                                    ScheduledExecutorService timer, ObservationRegistry observations) {
        this(runner, limits, clock, timer, observations, event -> {});
    }

    LocalReservationWatchController(LocalReservationRunner runner, RateLimiter limits, Clock clock,
                                    ScheduledExecutorService timer, ObservationRegistry observations,
                                    ApplicationEventPublisher events) {
        this(runner, limits, clock, timer, observations, events, null);
    }

    private LocalReservationWatchController(LocalReservationRunner runner, RateLimiter limits, Clock clock,
                                    ScheduledExecutorService timer, ObservationRegistry observations,
                                    ApplicationEventPublisher events, LocalWatchTelemetry telemetry) {
        this.runner = runner;
        this.limits = limits;
        this.clock = clock;
        this.timer = timer;
        this.observations = observations;
        this.events = events;
        this.telemetry = telemetry;
    }

    @PostMapping
    ResponseEntity<ApiResponse<View>> start(@Valid @RequestBody Approval approval, HttpServletRequest request) {
        long account = account();
        approval.validate(account, clock.instant());
        if (!limits.tryConsume("reservation-watch:" + account, RateLimiter.Policy.RESERVATION_MEMBER_CREATE)) {
            throw new BusinessException("자동 예약을 잠시 후 다시 요청해 주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
        var watch = runner.prepare(approval, SecurityUtil.getSessionId(), IpExtractor.extract(request));
        return reply(register(watch));
    }

    synchronized View register(LocalReservationWatch watch) {
        if (closed) throw LocalReservationRunner.unavailable();
        var now = clock.instant();
        var approval = watch.approval;
        var prior = watches.get(approval.memberId());
        if (prior != null && prior.approval.equals(approval) && prior.session.equals(watch.session)) return prior.view();
        if (prior != null && (prior.state() == State.WAITING || prior.state() == State.SUBMITTING)) {
            throw new BusinessException("이미 진행 중인 자동 예약이 있어요.", HttpStatus.CONFLICT);
        }
        used.values().removeIf(deadline -> !now.isBefore(deadline));
        if (!now.isBefore(approval.deadline()) || used.putIfAbsent(approval.id(), approval.deadline()) != null) {
            throw LocalReservationRunner.unavailable();
        }
        watches.put(approval.memberId(), watch);
        ScheduledFuture<?> cleanup = null;
        try {
            // 정리 작업이 거절되면 신청을 시작하지 않아요.
            cleanup = timer.schedule(() -> forget(watch), 20, TimeUnit.MINUTES);
            timer.schedule(() -> check(watch), 0, TimeUnit.SECONDS);
        } catch (RejectedExecutionException unavailable) {
            if (cleanup != null) cleanup.cancel(false);
            watch.stop(State.STOPPED);
            used.remove(approval.id(), approval.deadline());
            if (prior == null) watches.remove(approval.memberId());
            else watches.put(approval.memberId(), prior);
            throw LocalReservationRunner.unavailable();
        }
        return watch.view();
    }

    @GetMapping
    synchronized ResponseEntity<ApiResponse<View>> status() {
        var watch = watches.get(account());
        return reply(watch != null && watch.session.equals(SecurityUtil.getSessionId()) ? watch.view() : View.idle());
    }

    @DeleteMapping("/{id}")
    ResponseEntity<ApiResponse<View>> cancel(@PathVariable UUID id) {
        LocalReservationWatch watch;
        synchronized (this) {
            watch = watches.get(account());
            if (watch == null || !watch.session.equals(SecurityUtil.getSessionId()) || !watch.approval.id().equals(id)) {
                throw LocalReservationRunner.unavailable();
            }
            watch.stop(State.CANCELLED);
        }
        report(watch);
        return reply(watch.view());
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void withdrawn(MemberWithdrawn event) {
        stopMatching(watch -> watch.approval.memberId().equals(event.memberId()) || watch.ownerId.equals(event.memberId()));
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void closed(StoreClosed event) {
        stopMatching(watch -> watch.approval.storeId().equals(event.storeId()));
    }

    private void stopMatching(Predicate<LocalReservationWatch> matches) {
        List<LocalReservationWatch> stopped;
        synchronized (this) {
            stopped = watches.values().stream().filter(matches).toList();
            stopped.forEach(watch -> watch.stop(State.STOPPED));
        }
        stopped.forEach(this::report);
    }

    void check(LocalReservationWatch watch) {
        if (!watch.beginCheck()) return;
        long started = System.nanoTime();
        try {
            var time = lookup.invoke(() -> readAvailableTime(watch));
            if (!canCheck(watch)) return;
            if (time == null) {
                long delay = Math.min(30_000, Math.max(1, watch.approval.deadline().toEpochMilli() - clock.millis()));
                timer.schedule(() -> check(watch), delay, TimeUnit.MILLISECONDS);
            } else if (!runner.permitted(watch, time)) {
                watch.stop(State.STOPPED);
            } else if (watch.claim(time, clock.instant())) {
                watch.finish(runner.apply(watch, time));
            }
        } catch (RuntimeException failure) {
            // 커밋 결과가 불명확하면 다음 시간대로 재신청하지 않아요.
            watch.stop(State.STOPPED);
            watch.finish(State.CHECK_RESULT);
        } finally {
            watch.endCheck();
            long elapsed = Math.max(1, System.nanoTime() - started);
            if (watch.state() == State.WAITING) recordResult(State.WAITING, elapsed);
            else report(watch, elapsed);
        }
    }

    private boolean canCheck(LocalReservationWatch watch) {
        if (watch.state() != State.WAITING) return false;
        if (Thread.currentThread().isInterrupted() || !watch.approval.applyOnceWithoutDeposit()) watch.stop(State.STOPPED);
        else if (!clock.instant().isBefore(watch.approval.deadline())) watch.stop(State.EXPIRED);
        return watch.state() == State.WAITING;
    }

    private LocalTime readAvailableTime(LocalReservationWatch watch) {
        if (!canCheck(watch)) return null;
        try {
            // 매번 새 읽기 트랜잭션에서 세션과 가게 동의를 다시 확인해요.
            return runner.next(watch);
        } catch (CannotAcquireLockException busy) {
            // 재시도 로그에 SQL과 요청 원문을 남기지 않아요.
            throw new CannotAcquireLockException("Reservation availability lock busy");
        } catch (RuntimeException unavailable) {
            watch.stop(State.STOPPED);
            return null;
        }
    }

    private void report(LocalReservationWatch watch) {
        report(watch, 0);
    }

    private void report(LocalReservationWatch watch, long elapsedNanos) {
        var result = watch.takeResult();
        if (result == null) return;
        recordResult(result, elapsedNanos);
        try {
            events.publishEvent(new Result(result));
        } catch (RuntimeException ignored) {
            // 세션의 상태 조회는 이벤트 전달 실패와 무관하게 유지해요.
        }
    }

    @EventListener
    public void finished(Result result) {
        LOG.atDebug().addKeyValue("state", result.state().name()).log("Local reservation watch finished");
    }

    private void recordResult(State state, long elapsedNanos) {
        try {
            Observation.createNotStarted(LocalWatchTelemetry.NAME, observations)
                    .lowCardinalityKeyValue("state", state.name()).start().stop();
        } catch (RuntimeException ignored) {
            // 기록 실패로 예약 결과를 바꾸거나 다시 신청하지 않아요.
        }
        if (telemetry != null) telemetry.record(state, elapsedNanos);
    }

    private long account() {
        var member = SecurityUtil.getCurrentMember();
        var session = SecurityUtil.getSessionId();
        if (!member.isAdmin() || member.isSuspended() || member.getId() == null || session == null || session.isBlank()) {
            throw new BusinessException("자동 예약을 사용할 권한이 없어요.", HttpStatus.FORBIDDEN);
        }
        return member.getId();
    }

    private ResponseEntity<ApiResponse<View>> reply(View data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(data, "자동 예약 상태를 확인했어요."));
    }

    private synchronized void forget(LocalReservationWatch watch) {
        watches.remove(watch.approval.memberId(), watch);
        used.remove(watch.approval.id(), watch.approval.deadline());
    }

    @PreDestroy
    void shutdown() {
        List<LocalReservationWatch> remaining;
        synchronized (this) {
            if (closed) return;
            closed = true;
            remaining = List.copyOf(watches.values());
            remaining.forEach(watch -> watch.stop(State.STOPPED));
            timer.shutdownNow();
            watches.clear();
            used.clear();
        }
        remaining.forEach(this::report);
    }
}
