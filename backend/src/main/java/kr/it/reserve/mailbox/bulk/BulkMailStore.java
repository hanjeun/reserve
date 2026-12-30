package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.mailbox.service.MarketingMailRecipients;
import kr.it.reserve.mailbox.service.MarketingMailRecipients.Consent;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

final class BulkMailStore {
    static final long LEASE_MS = 120_000;
    record Job(String id, String token, String batch, long adminId, String recipient, BulkMailPayload payload,
               Long firstAttempt, int attempts, String providerId, boolean localOnly) {}
    private record Batch(String id, String fingerprint, boolean local, int total) {}
    private record Handoff(String recipient, long leaseUntil, Long firstAttempt, int attempts) {}

    // 접수 때 요구한 증빙은 처리기 교체나 설정 해제로 생략할 수 없어요.
    private static String proof(Consent consent, String job, String email, boolean requireEvidence) {
        String version = requireEvidence ? "bulk-consent-notice-v3" : "bulk-consent-v3";
        return AdminMailService.fingerprint(List.of(), version, job, email,
                Long.toString(consent.memberId()), Long.toString(consent.historyId()), consent.addressVersion());
    }

    private final JdbcTemplate db;
    private final MarketingMailRecipients recipients;
    private final TransactionTemplate tx;
    private final ObjectMapper json;

    BulkMailStore(JdbcTemplate db, PlatformTransactionManager transactions, ObjectMapper json,
                  MarketingMailRecipients recipients) {
        this.db = db;
        this.recipients = recipients;
        this.tx = new TransactionTemplate(transactions);
        this.json = json;
    }

    Optional<BulkMailReceipt> previous(long admin, UUID request, String fingerprint, boolean local) {
        return db.query("""
                SELECT batch_id, fingerprint, local_only, total FROM admin_mail_batch
                WHERE admin_id = ? AND request_id = ?
                """, (rs, i) -> new Batch(rs.getString(1), rs.getString(2), rs.getBoolean(3), rs.getInt(4)),
                admin, request.toString()).stream().findFirst().map(batch -> {
            if (!fingerprint.equals(batch.fingerprint()) || local != batch.local()) {
                throw new BusinessException("같은 요청 번호에 다른 메일이 등록되어 있어요.", HttpStatus.CONFLICT);
            }
            return status(admin, batch.id());
        });
    }

    // 같은 시각에 여러 번 바뀔 수 있어요. 철회까지 포함한 최신 행을 먼저 찾고 동의 여부를 확인해요.
    BulkMailReceipt insert(long admin, UUID request, String fingerprint, boolean local, List<String> addresses,
                           BulkMailPayload payload, long now) {
        String id = UUID.randomUUID().toString();
        int count = addresses.size();
        var jobs = new ArrayList<Object[]>(count);
        var proofs = new HashSet<String>();
        Map<String, Consent> consents = payload.marketing() ? recipients.current(addresses, now) : Map.of();
        for (int i = 0; i < count; i++) {
            String job = UUID.randomUUID().toString();
            String email = addresses.get(i);
            if (payload.marketing()) {
                Consent consent = consents.get(email);
                if (consent == null) {
                    throw new BusinessException("광고 수신 동의를 확인할 수 없는 주소가 있어요.", HttpStatus.BAD_REQUEST);
                }
                proofs.add(proof(consent, job, email, recipients.requiresEvidence()));
            }
            jobs.add(new Object[]{job, id, i + 1, email, now, now});
        }
        byte[] bytes;
        try {
            bytes = json.writeValueAsBytes(payload.withConsentProofs(proofs));
        } catch (IOException e) {
            throw new IllegalStateException("Cannot encode bulk mail");
        }
        tx.executeWithoutResult(status -> {
            db.update("""
                    INSERT INTO admin_mail_batch
                    (batch_id, admin_id, request_id, fingerprint, local_only, payload, total, remaining, created_ms)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, id, admin, request.toString(), fingerprint, local, bytes, count, count, now);
            db.batchUpdate("""
                    INSERT INTO admin_mail_outbox(job_id, batch_id, ordinal_no, recipient, state, next_ms, relay_ms)
                    VALUES (?, ?, ?, ?, 'PENDING', ?, ?)
                    """, jobs);
        });
        return new BulkMailReceipt(id, local, count, count, 0, 0, 0, 0, List.of());
    }

    BulkMailReceipt status(long admin, String id) {
        record Row(int position, String state, String reason, boolean local) {}
        var rows = db.query("""
                SELECT j.ordinal_no, j.state, j.reason, b.local_only FROM admin_mail_batch b
                JOIN admin_mail_outbox j ON j.batch_id = b.batch_id
                WHERE b.admin_id = ? AND b.batch_id = ? ORDER BY j.ordinal_no
                """, (rs, i) -> new Row(rs.getInt(1), rs.getString(2), rs.getString(3), rs.getBoolean(4)), admin, id);
        if (rows.isEmpty()) throw new BusinessException("발송 요청을 찾을 수 없어요.", HttpStatus.NOT_FOUND);
        int sent = 0, simulated = 0, blocked = 0, review = 0;
        var issues = new ArrayList<BulkMailReceipt.Issue>();
        for (Row row : rows) {
            switch (row.state()) {
                case "SENT" -> sent++;
                case "SIMULATED" -> simulated++;
                case "BLOCKED" -> blocked++;
                case "REVIEW" -> review++;
                default -> { continue; }
            }
            if (row.reason() != null) issues.add(new BulkMailReceipt.Issue(row.position(), row.state(), row.reason()));
        }
        return new BulkMailReceipt(id, rows.getFirst().local(), rows.size(),
                rows.size() - sent - simulated - blocked - review, sent, simulated, blocked, review, issues);
    }

    // 스트림이 사라지거나 게시 직후 서버가 멈춰도 DB에서 만료된 작업을 다시 찾을 수 있어요.
    List<String> due(long now, int limit, boolean local) {
        return db.queryForList("""
                SELECT j.job_id FROM admin_mail_outbox j JOIN admin_mail_batch b ON b.batch_id = j.batch_id
                WHERE j.state IN ('PENDING','SENDING','ACCEPTED') AND j.relay_ms <= ? AND j.next_ms <= ?
                  AND b.local_only = ? ORDER BY j.relay_ms, j.job_id LIMIT ?
                """, String.class, now, now, local, limit);
    }

    boolean reservePublish(String id, long now) {
        return db.update("""
                UPDATE admin_mail_outbox SET relay_ms = ? WHERE job_id = ? AND relay_ms <= ? AND next_ms <= ?
                  AND state IN ('PENDING','SENDING','ACCEPTED')
                """, now + 60_000, id, now, now) == 1;
    }

    Optional<Job> claim(String id, long now, boolean local) {
        String token = UUID.randomUUID().toString();
        long until = now + LEASE_MS;
        return Objects.requireNonNull(tx.execute(status -> {
            if (db.update("""
                    UPDATE admin_mail_outbox SET state = 'SENDING', lease_token = ?, next_ms = ?, relay_ms = ?
                    WHERE job_id = ? AND state IN ('PENDING','SENDING','ACCEPTED') AND next_ms <= ?
                    AND batch_id IN (SELECT batch_id FROM admin_mail_batch WHERE local_only = ?)
                    """, token, until, until, id, now, local) == 0) return Optional.<Job>empty();
            return db.query("""
                    SELECT j.batch_id, b.admin_id, j.recipient, b.payload, j.first_attempt_ms, j.attempts,
                           j.provider_id, b.local_only FROM admin_mail_outbox j
                    JOIN admin_mail_batch b ON b.batch_id = j.batch_id WHERE j.job_id = ?
                    """, (rs, index) -> {
                try {
                    return new Job(id, token, rs.getString(1), rs.getLong(2), rs.getString(3),
                            json.readValue(rs.getBytes(4), BulkMailPayload.class),
                            rs.getObject(5, Long.class), rs.getInt(6), rs.getString(7), rs.getBoolean(8));
                } catch (IOException e) {
                    throw new IllegalStateException("Cannot decode bulk mail");
                }
            }, id).stream().findFirst();
        }));
    }

    boolean hasConsent(Job job, long now) {
        var proofs = job.payload().consentProofs();
        if (proofs == null || proofs.isEmpty() || job.recipient() == null) return false;
        Consent consent = recipients.current(List.of(job.recipient()), now).get(job.recipient());
        if (consent == null) return false;
        // 기존 작업도 활성 환경에서는 current가 현재 증빙까지 확인해요.
        return proofs.contains(proof(consent, job.id(), job.recipient(), false))
                || recipients.requiresEvidence() && proofs.contains(proof(consent, job.id(), job.recipient(), true));
    }

    boolean beforeTransport(Job job, Clock clock) {
        if (!job.payload().marketing()) return startAttempt(job, clock.millis());
        // 한도 확인 중에도 철회할 수 있어요. 회원 변경과 시도 기록을 직렬화하고 전송은 커밋 후에 해요.
        return Boolean.TRUE.equals(tx.execute(status -> {
            var locked = db.queryForList("SELECT member_id FROM member WHERE email = ? FOR UPDATE",
                    Long.class, job.recipient());
            if (locked.size() != 1 || !hasConsent(job, clock.millis())) {
                refuse(job, "CONSENT_REVOKED");
                return false;
            }
            return startAttempt(job, clock.millis());
        }));
    }

    private boolean startAttempt(Job job, long now) {
        return db.update("""
                UPDATE admin_mail_outbox SET first_attempt_ms = COALESCE(first_attempt_ms, ?), attempts = attempts + 1
                WHERE job_id = ? AND lease_token = ? AND next_ms > ? AND provider_id IS NULL
                """, now, job.id(), job.token(), now) == 1;
    }

    // 시도 기록의 커밋 응답이 지연될 수 있어요. 새 조회로 소유권과 수신 동의를 확인하고 외부 호출 중에는 잠그지 않아요.
    boolean readyForMarketingTransport(Job job, Clock clock) {
        var handoff = db.query("""
                SELECT j.recipient, j.next_ms, j.first_attempt_ms, j.attempts
                FROM admin_mail_outbox j JOIN admin_mail_batch b ON b.batch_id = j.batch_id
                WHERE j.job_id = ? AND j.batch_id = ? AND j.lease_token = ?
                  AND j.state = 'SENDING' AND j.provider_id IS NULL AND b.admin_id = ? AND b.local_only = ?
                """, (rs, index) -> new Handoff(rs.getString(1), rs.getLong(2), rs.getObject(3, Long.class), rs.getInt(4)),
                job.id(), job.batch(), job.token(), job.adminId(), job.localOnly()).stream().findFirst().orElse(null);
        if (handoff == null || handoff.attempts() != job.attempts() + 1) return false;
        boolean allowed = job.recipient().equals(handoff.recipient()) && hasConsent(job, clock.millis());
        long now = clock.millis();
        if (now >= handoff.leaseUntil()) return false;
        Long first = handoff.firstAttempt();
        if (first == null || now < first || now - first >= BulkMailWorker.RETRY_WINDOW || handoff.attempts() > 12
                || (job.attempts() > 0 && !first.equals(job.firstAttempt()))) {
            hold(job, "CHECK_PROVIDER");
            return false;
        }
        // job에는 이번 시도 이전의 횟수가 있어 미전송과 과거 수락 여부가 불확실한 요청을 구분해요.
        if (!allowed) refuse(job, "CONSENT_REVOKED");
        return allowed;
    }

    private boolean retry(Job job, long when, String reason) {
        return db.update("""
                UPDATE admin_mail_outbox SET state = 'PENDING', lease_token = NULL, next_ms = ?, relay_ms = ?, reason = ?
                WHERE job_id = ? AND lease_token = ? AND provider_id IS NULL
                """, when, when, reason, job.id(), job.token()) == 1;
    }

    void retryTransport(Job job, long when) {
        retry(job, when, "RETRY");
    }

    void deferBatch(Job job, long when) {
        if (!retry(job, when, "RATE_LIMIT")) return;
        // 한도가 풀리기 전까지 같은 첨부를 수신자마다 다시 읽지 않아요. 수락 기록 복구와 재시도는 별개예요.
        db.update("""
                UPDATE admin_mail_outbox SET next_ms = ?, relay_ms = ?
                WHERE batch_id = ? AND state = 'PENDING' AND first_attempt_ms IS NULL AND next_ms < ?
                """, when, when, job.batch(), when);
    }

    boolean accepted(Job job, String providerId) {
        return db.update("""
                UPDATE admin_mail_outbox SET state = 'ACCEPTED', provider_id = ?
                WHERE job_id = ? AND lease_token = ? AND provider_id IS NULL
                """, providerId, job.id(), job.token()) == 1;
    }

    void hold(Job job, String reason) {
        // 미확정 건은 재발송하지 않아요. 대조에 필요한 작업 번호·수신 순번·시도 기록만 남겨요.
        complete(job, "REVIEW", reason, null);
    }

    void refuse(Job job, String reason) {
        if (job.firstAttempt() != null || job.attempts() > 0) hold(job, "CHECK_PROVIDER");
        else complete(job, "BLOCKED", reason, null);
    }

    // 공급자가 수락한 뒤에는 보낸 메일함 기록과 완료 처리를 같은 트랜잭션에서만 수행해요.
    void complete(Job job, String state, String reason, java.util.function.Supplier<Long> archive) {
        tx.executeWithoutResult(status -> {
            if (db.update("""
                    UPDATE admin_mail_outbox SET state = ?, reason = ?, recipient = NULL, lease_token = NULL
                    WHERE job_id = ? AND lease_token = ?
                    """, state, reason, job.id(), job.token()) == 0) return;
            if (archive != null) {
                Long sent = archive.get();
                db.update("UPDATE admin_mail_outbox SET sent_mail_id = ? WHERE job_id = ?", sent, job.id());
            }
            db.update("""
                    UPDATE admin_mail_batch SET payload = CASE WHEN remaining = 1 THEN NULL ELSE payload END,
                    remaining = remaining - 1 WHERE batch_id = ?
                    """, job.batch());
        });
    }
}
