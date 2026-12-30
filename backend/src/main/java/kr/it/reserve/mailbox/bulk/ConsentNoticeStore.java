package kr.it.reserve.mailbox.bulk;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import kr.it.reserve.mailbox.service.MarketingMailRecipients;
import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.member.service.ConsentNoticeEligibility;
import kr.it.reserve.member.service.MarketingConsentRecorder;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import static kr.it.reserve.member.entity.MarketingConsentHistory.consentDay;

final class ConsentNoticeStore implements MarketingConsentRecorder, MarketingMailRecipients.Evidence {
    static final ZoneId SEOUL = MarketingConsentHistory.NOTICE_ZONE;
    private static final long RECHECK_MS = Duration.ofHours(6).toMillis();
    private static final long LAST_CHECK_MS = Duration.ofMinutes(1).toMillis();
    record Job(String id, String token, long member, long history, LocalDate agreed, LocalDate due,
               byte[] recipientTag, String payloadHash, int attempts, Long firstAttempt) {}
    record Alerts(long atRisk, long missed, long review) {}
    private record Candidate(Job job, boolean checkHold) {}
    private record Recipient(String email, boolean protectedAccount, LocalDateTime suspendedUntil, String addressVersion) {}
    private record History(long id, boolean agreed, LocalDateTime recorded) {}
    private record Handoff(Recipient recipient, LocalDateTime recorded, long leaseUntil, Long firstAttempt) {}

    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final boolean local;
    private final SecretKeySpec key;
    private final Supplier<ConsentNoticeEligibility> eligibility;

    ConsentNoticeStore(JdbcTemplate db, PlatformTransactionManager transactions, Clock clock, boolean local,
                       String addressKey, Supplier<ConsentNoticeEligibility> eligibility) {
        this.db = db;
        this.tx = new TransactionTemplate(transactions);
        this.clock = clock;
        this.local = local;
        byte[] bytes = addressKey.getBytes(StandardCharsets.UTF_8);
        if (addressKey.isBlank() || bytes.length < 32) throw new IllegalStateException("Missing consent notice address key");
        this.key = new SecretKeySpec(bytes, "HmacSHA256");
        this.eligibility = eligibility;
    }

    // 동의 이력과 같은 커밋에 묶어요. 예전 주소를 알 수 없는 과거 회원은 자동 등록하지 않아요.
    @Override
    public void record(MarketingConsentHistory history) {
        var member = history.getMember();
        cancel(member.getId());
        if (!history.isAgreed()) return;
        LocalDate day = consentDay(history.getCreatedAt());
        String reason = verificationHold(member, history.getId());
        byte[] tag = reason == null ? tag(member.getId(), history.getId(), member.getEmail(), member.getMailAddressVersion()) : null;
        insert(history.getId(), day, day.plusYears(2), tag, reason);
    }

    // 주소를 확인해도 동의일·주기는 그대로예요. 한 번이라도 시도한 요청은 주소를 바꿔 재사용하지 않아요.
    @Override
    public void addressChanged(Member member) {
        if (!member.isMarketingAgreed() || member.getId() == null) return;
        tx.executeWithoutResult(status -> {
            History latest = latestConsent(member.getId());
            if (latest == null || !latest.agreed()) return;
            String hold = verificationHold(member, latest.id());
            byte[] tag = hold == null
                    ? tag(member.getId(), latest.id(), member.getEmail(), member.getMailAddressVersion()) : null;
            db.update("""
                    UPDATE marketing_consent_notice
                    SET state = 'REVIEW', reason = 'ADDRESS_CHANGED', recipient_tag = NULL,
                        lease_token = NULL, completed_ms = ?
                    WHERE history_id = ? AND local_only = ? AND attempts > 0 AND state IN ('WAITING','SENDING')
                    """, clock.millis(), latest.id(), local);
            db.update("""
                    UPDATE marketing_consent_notice
                    SET next_ms = CASE WHEN state = 'SENDING' THEN ? ELSE next_ms END,
                        state = ?, reason = ?, recipient_tag = ?, lease_token = NULL, completed_ms = ?, request_id = ?
                    WHERE history_id = ? AND local_only = ? AND attempts = 0 AND first_attempt_ms IS NULL
                      AND payload_hash IS NULL AND provider_id IS NULL
                      AND (state IN ('WAITING','SENDING') OR (state = 'REVIEW' AND reason = 'ADDRESS_UNVERIFIED'))
                    """, clock.millis(), hold == null ? "WAITING" : "REVIEW", hold, tag, hold == null ? null : clock.millis(),
                    UUID.randomUUID().toString(), latest.id(), local);
        });
    }

    private String verificationHold(Member member, long history) {
        // 소셜 임시 주소도 처음 동의할 당시의 자격이 확인돼야 나중에 실주소를 연결해요.
        if (member.isOAuthUser() && member.getEmail() != null && member.getEmail().endsWith(".local")) {
            String hold = unverifiedConsent(member.getId(), history);
            return hold == null ? "ADDRESS_UNVERIFIED" : hold;
        }
        String reason = unverified(member.getId(), history, member.getEmail());
        if (reason != null) return reason;
        return MarketingMailRecipients.verifiedAddressVersion(member.getMailAddressVersion()) ? null : "ADDRESS_UNVERIFIED";
    }

    @EventListener
    public void withdrawn(MemberWithdrawn event) {
        cancel(event.memberId());
    }

    private void cancel(long member) {
        // 전송이 이미 시작됐다면 확인 전에는 재시도하지 않고 같은 요청의 늦은 수락만 기록해요.
        db.update("""
                UPDATE marketing_consent_notice
                SET state = CASE WHEN attempts = 0 THEN 'STOPPED' ELSE 'REVIEW' END,
                    reason = 'CONSENT_ENDED', recipient_tag = NULL, completed_ms = ?
                WHERE local_only = ? AND state IN ('WAITING','SENDING') AND history_id IN
                    (SELECT marketing_consent_history_id FROM marketing_consent_history WHERE member_id = ?)
                """, clock.millis(), local, member);
    }

    private void insert(long history, LocalDate agreed, LocalDate due, byte[] tag, String reason) {
        db.update("""
                INSERT INTO marketing_consent_notice
                (history_id, due_on, local_only, consent_on, request_id, recipient_tag, state, next_ms, reason, completed_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, history, due, local, agreed, UUID.randomUUID().toString(), tag,
                reason == null ? "WAITING" : "REVIEW", opens(due), reason, reason == null ? null : clock.millis());
    }

    long missingEvidence() {
        Long count = db.queryForObject("""
                SELECT COUNT(*) FROM member m
                WHERE m.deleted_at IS NULL AND m.marketing_agreed = TRUE AND NOT EXISTS (
                    SELECT 1 FROM marketing_consent_notice n
                    JOIN marketing_consent_history h ON h.marketing_consent_history_id = n.history_id
                    WHERE h.member_id = m.member_id AND h.agreed = TRUE AND n.local_only = ?
                      AND h.marketing_consent_history_id = (SELECT MAX(marketing_consent_history_id)
                           FROM marketing_consent_history WHERE member_id = m.member_id)
                      AND n.state IN ('WAITING','SENDING'))
                """, Long.class, local);
        return count == null ? 0 : count;
    }

    Alerts alerts(LocalDate today) {
        // 다음 회차가 있어도 이번 기한 누락이나 미확정 응답은 별도로 확인해야 해요.
        return db.queryForObject("""
                SELECT COUNT(CASE WHEN state IN ('WAITING','SENDING') AND due_on <= ? THEN 1 END),
                       COUNT(CASE WHEN state = 'MISSED' AND completed_ms >= ? THEN 1 END),
                       COUNT(CASE WHEN state = 'REVIEW' THEN 1 END)
                FROM marketing_consent_notice
                WHERE local_only = ? AND state IN ('WAITING','SENDING','MISSED','REVIEW')
                """, (rs, row) -> new Alerts(rs.getLong(1), rs.getLong(2), rs.getLong(3)),
                today.plusDays(7), today.minusDays(1).atStartOfDay(SEOUL).toInstant().toEpochMilli(), local);
    }

    List<String> due(int limit) {
        return db.queryForList("""
                SELECT request_id FROM marketing_consent_notice
                WHERE local_only = ? AND state IN ('WAITING','SENDING') AND next_ms <= ?
                ORDER BY next_ms, request_id LIMIT ?
                """, String.class, local, clock.millis(), limit);
    }

    Optional<Job> claim(String id) {
        long now = clock.millis();
        String token = UUID.randomUUID().toString();
        if (db.update("""
                UPDATE marketing_consent_notice SET state = 'SENDING', lease_token = ?, next_ms = ?
                WHERE request_id = ? AND local_only = ? AND state IN ('WAITING','SENDING') AND next_ms <= ?
                """, token, now + BulkMailStore.LEASE_MS, id, local, now) != 1) return Optional.empty();
        // 일시 보류 중인 건은 공용 발송 한도를 쓰기 전에 확인해요. 이 조회만으로 전송을 허용하지 않아요.
        return db.query("""
                SELECT h.member_id, n.history_id, n.consent_on, n.due_on, n.recipient_tag, n.payload_hash,
                       n.attempts, n.first_attempt_ms, (m.account_recovery_digest IS NOT NULL OR m.status = 'SUSPENDED')
                FROM marketing_consent_notice n
                JOIN marketing_consent_history h ON h.marketing_consent_history_id = n.history_id
                LEFT JOIN member m ON m.member_id = h.member_id
                WHERE n.request_id = ? AND n.lease_token = ? AND n.state = 'SENDING'
                """, (rs, row) -> new Candidate(new Job(id, token, rs.getLong(1), rs.getLong(2),
                rs.getObject(3, LocalDate.class), rs.getObject(4, LocalDate.class), rs.getBytes(5),
                rs.getString(6), rs.getInt(7), rs.getObject(8, Long.class)), rs.getBoolean(9)), id, token)
                .stream().findFirst()
                .filter(candidate -> !candidate.checkHold()
                        || tx.execute(status -> currentRecipient(candidate.job())) != null)
                .map(Candidate::job);
    }

    void defer(Job job, long next) {
        db.update("""
                UPDATE marketing_consent_notice SET state = 'WAITING', next_ms = ?, lease_token = NULL
                WHERE request_id = ? AND lease_token = ? AND state = 'SENDING'
                """, next, job.id(), job.token());
    }

    // 동의 변경·탈퇴와 같은 회원 잠금 아래 시도를 기록해요. 공급자는 커밋 후 호출해요.
    String begin(Job job, String hash) {
        return tx.execute(status -> {
            String email = currentRecipient(job);
            if (email == null) return null;
            long now = clock.millis();
            if (job.attempts() > 0 && !hash.equals(job.payloadHash())) {
                finish(job, "REVIEW", "CHECK_PROVIDER", true);
                return null;
            }
            int rows = db.update("""
                    UPDATE marketing_consent_notice SET first_attempt_ms = COALESCE(first_attempt_ms, ?),
                        attempts = attempts + 1, payload_hash = ?, next_ms = ?
                    WHERE request_id = ? AND lease_token = ? AND state = 'SENDING' AND next_ms > ? AND attempts = ?
                    """, now, hash, now + BulkMailStore.LEASE_MS, job.id(), job.token(), now, job.attempts());
            return rows == 1 ? email : null;
        });
    }

    // 커밋 응답이나 증빙 확인이 늦어질 수 있어요. 전송 직전 한 번 더 읽고 외부 호출 중에는 잠그지 않아요.
    boolean beforeTransport(Job job, String email, String hash) {
        String reason = unverified(job.member(), job.history(), email);
        if (reason != null) {
            finish(job, "REVIEW", reason, false);
            return false;
        }
        var handoff = db.query("""
                SELECT m.email, m.account_recovery_digest IS NOT NULL,
                       CASE WHEN m.status = 'SUSPENDED' THEN m.suspended_until END, h.created_at,
                       n.next_ms, n.first_attempt_ms, m.mail_address_version
                FROM marketing_consent_notice n
                JOIN marketing_consent_history h ON h.marketing_consent_history_id = n.history_id
                JOIN member m ON m.member_id = h.member_id
                WHERE n.request_id = ? AND n.lease_token = ? AND n.state = 'SENDING' AND n.local_only = ?
                  AND n.attempts = ? AND n.payload_hash = ? AND n.history_id = ? AND n.recipient_tag = ?
                  AND n.consent_on = ? AND n.due_on = ? AND m.member_id = ? AND h.agreed = TRUE
                  AND n.history_id = (SELECT MAX(x.marketing_consent_history_id)
                                      FROM marketing_consent_history x WHERE x.member_id = m.member_id)
                  AND m.deleted_at IS NULL AND m.marketing_agreed = TRUE AND m.terms_agreed = TRUE
                  AND (m.status = 'ACTIVE' OR (m.status = 'SUSPENDED' AND m.suspended_until IS NOT NULL))
                """, (rs, row) -> new Handoff(new Recipient(rs.getString(1), rs.getBoolean(2),
                rs.getObject(3, LocalDateTime.class), rs.getString(7)), rs.getObject(4, LocalDateTime.class),
                rs.getLong(5), rs.getObject(6, Long.class)), job.id(), job.token(), local,
                job.attempts() + 1, hash, job.history(), job.recipientTag(), job.agreed(), job.due(), job.member())
                .stream().findFirst().orElse(null);
        if (handoff == null || !email.equals(handoff.recipient().email())
                || !matches(job.member(), job.history(), email, handoff.recipient().addressVersion(), job.recipientTag())) {
            finish(job, "REVIEW", "HANDOFF_CHANGED", false);
            return false;
        }
        if (handoff.recorded() == null || !job.agreed().equals(consentDay(handoff.recorded()))) {
            finish(job, "REVIEW", "DATE_UNVERIFIED", false);
            return false;
        }
        long now = clock.millis();
        if (now >= handoff.leaseUntil()) return false;
        if (handoff.firstAttempt() == null || now < handoff.firstAttempt()
                || now - handoff.firstAttempt() >= BulkMailWorker.RETRY_WINDOW) {
            finish(job, "REVIEW", "CHECK_PROVIDER", true);
            return false;
        }
        return ready(job, handoff.recipient(), now);
    }

    private String currentRecipient(Job job) {
        Recipient recipient = db.query("""
                SELECT email, account_recovery_digest IS NOT NULL,
                       CASE WHEN status = 'SUSPENDED' THEN suspended_until END, mail_address_version
                FROM member
                WHERE member_id = ? AND deleted_at IS NULL AND marketing_agreed = TRUE AND terms_agreed = TRUE
                  AND (status = 'ACTIVE' OR (status = 'SUSPENDED' AND suspended_until IS NOT NULL)) FOR UPDATE
                """, (rs, row) -> new Recipient(rs.getString(1), rs.getBoolean(2),
                rs.getObject(3, LocalDateTime.class), rs.getString(4)), job.member()).stream().findFirst().orElse(null);
        String email = recipient == null ? null : recipient.email();
        History latest = email == null ? null : latestConsent(job.member());
        if (latest == null || !latest.agreed() || latest.id() != job.history()) {
            finish(job, job.attempts() == 0 ? "STOPPED" : "REVIEW", "INACTIVE_OR_REVOKED", false);
            return null;
        }
        String reason = verificationFailure(job.member(), job.history(), email, latest.recorded(),
                job.agreed(), job.due(), job.recipientTag(), recipient.addressVersion());
        if (reason != null) {
            finish(job, "REVIEW", reason, false);
            return null;
        }
        return ready(job, recipient, clock.millis()) ? email : null;
    }

    private History latestConsent(long member) {
        return db.query("""
                SELECT marketing_consent_history_id, agreed, created_at FROM marketing_consent_history
                WHERE member_id = ? ORDER BY marketing_consent_history_id DESC LIMIT 1 FOR UPDATE
                """, (rs, row) -> new History(rs.getLong(1), rs.getBoolean(2), rs.getObject(3, LocalDateTime.class)),
                member).stream().findFirst().orElse(null);
    }

    @Override
    public boolean localOnly() {
        return local;
    }

    @Override
    public boolean verified(MarketingMailRecipients.Consent consent, String email, LocalDateTime recorded,
                            LocalDate agreed, LocalDate due, byte[] recipientTag) {
        return verificationFailure(consent.memberId(), consent.historyId(), email, recorded, agreed, due, recipientTag, consent.addressVersion()) == null;
    }

    private String verificationFailure(long member, long history, String email, LocalDateTime recorded,
                                       LocalDate agreed, LocalDate due, byte[] recipientTag, String addressVersion) {
        // 원동의일 불일치는 철회로 간주하거나 새 날짜로 자동 보정하지 않아요.
        if (recorded == null || !agreed.equals(consentDay(recorded))) return "DATE_UNVERIFIED";
        int years = due.getYear() - agreed.getYear();
        if (years < 2 || years % 2 != 0 || !agreed.plusYears(years).equals(due)) return "DATE_UNVERIFIED";
        String reason = unverified(member, history, email);
        if (reason != null) return reason;
        return matches(member, history, email, addressVersion, recipientTag) ? null : "ADDRESS_CHANGED";
    }

    private boolean ready(Job job, Recipient recipient, long now) {
        long deadline = job.due().atStartOfDay(SEOUL).toInstant().toEpochMilli();
        boolean uncertain = job.attempts() > 0;
        if (now >= deadline) {
            finish(job, uncertain ? "REVIEW" : "MISSED", "DEADLINE", true);
            return false;
        }
        if (now < opens(job.due())) {
            defer(job, opens(job.due()));
            return false;
        }
        if (uncertain) {
            if (job.firstAttempt() == null || now < job.firstAttempt()
                    || now - job.firstAttempt() >= BulkMailWorker.RETRY_WINDOW || job.attempts() >= 12) {
                finish(job, "REVIEW", "CHECK_PROVIDER", true);
                return false;
            }
            deadline = Math.min(deadline, job.firstAttempt() + BulkMailWorker.RETRY_WINDOW);
        }
        LocalDateTime until = recipient.suspendedUntil();
        boolean suspended = until != null && !LocalDateTime.now(clock).isAfter(until);
        if (!recipient.protectedAccount() && !suspended) return true;

        // 보류 확인은 전송 시도로 세지 않고 원래 기한과 공급자 재시도 한도를 연장하지 않아요.
        long next = deadline - now > LAST_CHECK_MS ? Math.min(now + RECHECK_MS, deadline - LAST_CHECK_MS) : deadline;
        if (suspended && !recipient.protectedAccount()) {
            long released = until.atZone(clock.getZone()).toInstant().toEpochMilli() + 1;
            if (released > now) next = Math.min(next, released);
        }
        defer(job, next);
        return false;
    }

    // 공급자가 수락한 동일 요청은 임대를 넘긴 뒤에도 확정해요. 철회·심사로 보류된 회차는 다시 열지 않아요.
    void accepted(Job job, String hash, String provider) {
        tx.executeWithoutResult(status -> {
            lockMember(job);
            String state = local ? "SIMULATED" : "ACCEPTED";
            int changed = db.update("""
                    UPDATE marketing_consent_notice SET state = ?, reason = NULL, provider_id = ?, completed_ms = ?,
                        recipient_tag = NULL, lease_token = NULL
                    WHERE request_id = ? AND local_only = ? AND history_id = ? AND consent_on = ? AND due_on = ?
                      AND attempts > ? AND payload_hash = ? AND recipient_tag = ? AND provider_id IS NULL
                      AND state IN ('SENDING','WAITING')
                    """, state, provider, clock.millis(), job.id(), local, job.history(), job.agreed(), job.due(),
                    job.attempts(), hash, job.recipientTag());
            if (changed == 1) {
                scheduleNext(job);
                return;
            }
            db.update("""
                    UPDATE marketing_consent_notice
                    SET state = CASE WHEN reason IN ('CONSENT_ENDED','CHECK_PROVIDER') THEN ? ELSE state END,
                        provider_id = ?, completed_ms = ?, lease_token = NULL
                    WHERE request_id = ? AND local_only = ? AND history_id = ? AND consent_on = ? AND due_on = ?
                      AND attempts > ? AND payload_hash = ? AND provider_id IS NULL AND state = 'REVIEW'
                    """, state, provider, clock.millis(), job.id(), local, job.history(), job.agreed(), job.due(),
                    job.attempts(), hash);
        });
    }

    void finish(Job job, String state, String reason, boolean repeat) {
        tx.executeWithoutResult(status -> {
            if (repeat) lockMember(job);
            int changed = db.update("""
                    UPDATE marketing_consent_notice SET state = ?, reason = ?, completed_ms = ?,
                        recipient_tag = NULL, lease_token = NULL
                    WHERE request_id = ? AND lease_token = ? AND state = 'SENDING'
                    """, state, reason, clock.millis(), job.id(), job.token());
            if (changed == 1 && repeat) scheduleNext(job);
        });
    }

    private void lockMember(Job job) {
        // 철회가 다음 회차 등록을 놓치지 않도록 두 경로 모두 회원부터 잠가요.
        db.queryForList("SELECT member_id FROM member WHERE member_id = ? FOR UPDATE", job.member());
    }

    private void scheduleNext(Job job) {
        // 윤년 동의는 2월 28일로 보정한 지난 기한 대신 원동의일로 매번 계산해요.
        int years = job.due().getYear() - job.agreed().getYear() + 2;
        insert(job.history(), job.agreed(), job.agreed().plusYears(years), job.recipientTag(), null);
    }

    private String unverified(long member, long history, String email) {
        return validAddress(email, local) ? unverifiedConsent(member, history) : "INVALID_ADDRESS";
    }

    private String unverifiedConsent(long member, long history) {
        var proof = eligibility.get();
        if (proof == null) return "AGE_UNVERIFIED";
        return proof.allowed(member, history) ? null : "CONSENT_UNVERIFIED";
    }

    static boolean validAddress(String email, boolean local) {
        if (email == null || email.length() > 254 || !email.matches("[^\\s@]+@[^\\s@]+\\.[a-zA-Z]{2,}")) return false;
        String domain = email.substring(email.lastIndexOf('@') + 1).toLowerCase(Locale.ROOT);
        if (local != domain.endsWith(".test") || domain.endsWith(".local") || domain.endsWith(".invalid")
                || domain.endsWith(".localhost") || domain.endsWith(".example")) return false;
        try {
            var parsed = new InternetAddress(email, true);
            return !parsed.isGroup() && email.equals(parsed.getAddress());
        } catch (AddressException invalid) {
            return false;
        }
    }

    private boolean matches(long member, long history, String email, String version, byte[] expected) {
        return MarketingMailRecipients.verifiedAddressVersion(version) && expected != null
                && MessageDigest.isEqual(expected, tag(member, history, email, version));
    }

    private byte[] tag(long member, long history, String email, String version) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            return mac.doFinal((member + "\n" + history + "\n" + email + "\n" + version).getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException("Cannot verify consent address");
        }
    }

    private static long opens(LocalDate due) {
        return due.minusDays(30).atTime(9, 0).atZone(SEOUL).toInstant().toEpochMilli();
    }
}
