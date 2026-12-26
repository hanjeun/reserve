package kr.it.reserve.mailbox.bulk;

import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.mailbox.bulk.BulkMailStore.Job;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.member.repository.MemberRepository;

import java.time.Clock;
import java.time.Duration;

final class BulkMailWorker {
    // 공급자의 24시간 보존 한도 안에서만 같은 키로 재전송해요.
    static final long RETRY_WINDOW = Duration.ofHours(23).toMillis();
    private final BulkMailStore store;
    private final BulkMailTransport transport;
    private final AdminMailService mail;
    private final MemberRepository members;
    private final ResourceRateLimiter limits;
    private final Clock clock;
    private final boolean local;

    BulkMailWorker(BulkMailStore store, BulkMailTransport transport, AdminMailService mail,
                   MemberRepository members, ResourceRateLimiter limits, Clock clock, boolean local) {
        this.store = store;
        this.transport = transport;
        this.mail = mail;
        this.members = members;
        this.limits = limits;
        this.clock = clock;
        this.local = local;
    }

    void handle(String id) {
        store.claim(id, clock.millis(), local).ifPresent(this::deliver);
    }

    private void deliver(Job job) {
        var payload = job.payload();
        String from = payload.from();
        String domain = from.substring(from.lastIndexOf('@') + 1).replace(">", "");
        String messageId = "<" + job.id() + "@" + domain + ">";
        // 수락이 기록돼 있으면 공급자에 다시 보내지 않고 보낸 메일함 기록만 복구해요.
        if (job.providerId() != null) {
            archive(job, messageId);
            return;
        }
        if (job.firstAttempt() != null && (clock.millis() - job.firstAttempt() >= RETRY_WINDOW || job.attempts() >= 12)) {
            store.hold(job, "CHECK_PROVIDER");
            return;
        }
        if (members.findByIdAndDeletedAtIsNull(job.adminId())
                .filter(admin -> admin.isAdmin() && !admin.isSuspended()).isEmpty()) {
            refuse(job, "ADMIN_REVOKED");
            return;
        }
        if (payload.marketing() && members.findByEmailAndDeletedAtIsNull(job.recipient())
                .filter(member -> member.isMarketingAgreed() && !member.isSuspended()).isEmpty()) {
            refuse(job, "CONSENT_REVOKED");
            return;
        }
        try {
            limits.adminMail(job.adminId());
        } catch (ResourceLimitException limited) {
            store.deferBatch(job, clock.millis() + 1000L * Math.max(1, limited.retryAfterSeconds()));
            return;
        }
        if (!store.beforeTransport(job, clock.millis())) return;
        var response = transport.send(job, messageId);
        switch (response.result()) {
            case ACCEPTED -> {
                if (store.accepted(job, response.id())) archive(job, messageId);
            }
            case REJECTED -> refuse(job, "PROVIDER_REJECTED");
            case REVIEW -> store.hold(job, "CHECK_PROVIDER");
            case RETRY -> store.retryTransport(job, clock.millis() + Math.min(900_000L, 5_000L << job.attempts()));
        }
    }

    private void refuse(Job job, String reason) {
        if (job.firstAttempt() != null) store.hold(job, "CHECK_PROVIDER");
        else store.complete(job, "BLOCKED", reason, null);
    }

    private void archive(Job job, String messageId) {
        var payload = job.payload();
        if (job.localOnly()) {
            store.complete(job, "SIMULATED", null, null);
        } else {
            store.complete(job, "SENT", null, () -> mail.archiveBulkDelivery(job.recipient(), payload.subject(),
                    payload.body(), payload.html(), messageId, payload.attachments()));
        }
    }
}
