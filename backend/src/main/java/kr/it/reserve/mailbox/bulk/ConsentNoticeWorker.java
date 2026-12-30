package kr.it.reserve.mailbox.bulk;

import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.mailbox.service.AdminMailService;
import lombok.extern.slf4j.Slf4j;

import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;

@Slf4j
final class ConsentNoticeWorker {
    // 실회원 ID와 겹치지 않는 한 구간을 모든 서버가 정기 안내용으로 공유해요.
    private static final long SYSTEM_MAIL = 0L;
    private static final DateTimeFormatter KOREAN_DATE = DateTimeFormatter.ofPattern("uuuu년 M월 d일");
    private final ConsentNoticeStore store;
    private final BulkMailTransport transport;
    private final ResourceRateLimiter limits;
    private final AdminMailService mail;
    private final String sender;
    private final boolean local;
    private final Clock clock;
    private LocalDate checked;

    ConsentNoticeWorker(ConsentNoticeStore store, BulkMailTransport transport, ResourceRateLimiter limits,
                        AdminMailService mail, String sender, boolean local, Clock clock) {
        this.store = store;
        this.transport = transport;
        this.limits = limits;
        this.mail = mail;
        this.sender = sender;
        this.local = local;
        this.clock = clock;
    }

    void tick() {
        try {
            for (String id : store.due(4)) {
                if (Thread.currentThread().isInterrupted()) return;
                try {
                    store.claim(id).ifPresent(this::deliver);
                } catch (RuntimeException failure) {
                    // 본문·주소나 원본 예외를 기록하지 않고 임대 만료 뒤 같은 요청 번호로 복구해요.
                    log.warn("Consent notice deferred: errorType={}", failure.getClass().getSimpleName());
                }
            }
            LocalDate today = LocalDate.now(clock.withZone(ConsentNoticeStore.SEOUL));
            if (!today.equals(checked)) {
                long missing = store.missingEvidence();
                var alerts = store.alerts(today);
                if (missing + alerts.atRisk() + alerts.missed() + alerts.review() > 0) {
                    log.warn("Consent notice check: withoutPlan={}, dueWithinWeek={}, recentlyMissed={}, review={}",
                            missing, alerts.atRisk(), alerts.missed(), alerts.review());
                }
                checked = today;
            }
        } catch (RuntimeException failure) {
            log.warn("Consent notice scan deferred: errorType={}", failure.getClass().getSimpleName());
        }
    }

    private void deliver(ConsentNoticeStore.Job job) {
        long deadline = job.due().atStartOfDay(ConsentNoticeStore.SEOUL).toInstant().toEpochMilli();
        if (clock.millis() < deadline) {
            try {
                limits.adminMail(SYSTEM_MAIL);
            } catch (ResourceLimitException limited) {
                store.defer(job, Math.min(deadline, clock.millis() + 1000L * Math.max(1, limited.retryAfterSeconds())));
                return;
            }
        }
        String subject = "[RESERVE] 광고성 이메일 수신동의 확인 안내";
        String body = KOREAN_DATE.format(job.agreed()) + "에 RESERVE의 광고성 이메일 수신에 동의하셨어요.\n"
                + "수신동의를 유지하려면 별도 조치가 필요하지 않아요.\n\n"
                + "마이페이지 → 내 정보 수정 → 설정에서\n‘이메일 마케팅 수신’을 끄면 동의가 철회돼요.";
        String html = mail.buildReplyHtml(body);
        String from = "RESERVE <" + sender + ">";
        String hash = AdminMailService.fingerprint(List.of(), from, subject, body, html);
        String recipient = store.begin(job, hash);
        if (recipient == null) return;
        var payload = new BulkMailPayload(from, subject, body, html, false, List.of());
        var request = new BulkMailStore.Job(job.id(), job.token(), job.id(), SYSTEM_MAIL, recipient,
                payload, job.firstAttempt(), job.attempts(), null, local);
        String messageId = "<" + job.id() + "@" + sender.substring(sender.lastIndexOf('@') + 1) + ">";
        if (!store.beforeTransport(job, recipient, hash)) return;
        var response = transport.send(request, messageId);
        switch (response.result()) {
            case ACCEPTED -> store.accepted(job, hash, response.id());
            case REJECTED, REVIEW -> store.finish(job, "REVIEW", "CHECK_PROVIDER", true);
            case RETRY -> store.defer(job, Math.min(deadline,
                    clock.millis() + Math.min(900_000L, 5_000L << job.attempts())));
        }
    }
}
