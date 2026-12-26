package kr.it.reserve.member.recovery;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.lifecycle.service.DataLifecycleGuard;
import kr.it.reserve.lifecycle.service.WithdrawalStoreSettings;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.mfa.MfaCrypto;
import kr.it.reserve.member.mfa.MfaPolicy;
import kr.it.reserve.member.mfa.MfaService;
import kr.it.reserve.member.repository.MemberRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class WithdrawalRecoveryService {
    public static final int RETENTION_DAYS = 30;
    private static final int REVIEW_DAYS = 7;
    private static final int PAGE_SIZE = 20;
    private static final String TABLE = "withdrawal_recovery";
    private static final RowMapper<Row> ROW = (rs, index) -> new Row(
            new RequestStatus(rs.getString("id"), Status.valueOf(rs.getString("status")), instant(rs, "requested_at"),
                    instant(rs, "reviewed_at"), instant(rs, "expires_at")),
            rs.getObject("preparing_member_id", Long.class), rs.getObject("preparing_auth_version", Integer.class),
            rs.getString("preparing_session_digest"), rs.getObject("applicant_id", Long.class),
            rs.getObject("reviewer_id", Long.class), rs.getString("snapshot_json"));

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final MemberRepository members;
    private final WithdrawalStoreSettings stores;
    private final DataLifecycleGuard lifecycle;
    private final MfaService mfa;
    private final MfaCrypto crypto;

    @Value("${reserve.withdrawal-recovery.enabled:false}") private boolean enabled;
    @Value("${reserve.withdrawal-recovery.retention-enabled:${reserve.withdrawal-recovery.enabled:false}}")
    private boolean retentionEnabled;

    public enum Status { PREPARED, AVAILABLE, PENDING, APPROVED, REJECTED }
    public enum Decision { APPROVE, REJECT }
    public record Preparation(String code, Instant confirmBy) {
        @Override public String toString() { return "Preparation[redacted]"; }
    }
    public record RequestStatus(String id, Status status, Instant requestedAt, Instant reviewedAt, Instant expiresAt) { }
    public record QueueItem(RequestStatus request, long applicantId, Long reviewerId, int storeSetups) { }
    public record QueuePage(List<QueueItem> items, boolean hasNext) { }
    private record Row(RequestStatus request, Long preparingMemberId, Integer preparingAuthVersion, String preparingSessionDigest,
            Long applicantId, Long reviewerId, String snapshotJson) { }

    public boolean enabled() { return enabled; }

    @Transactional
    public Preparation prepare(Member authenticated, String sessionId) {
        requireEnabled();
        Member member = lockActive(authenticated.getId());
        if (member.getAuthVersion() != authenticated.getAuthVersion() || sessionId == null) throw needsProof();
        lifecycle.requireMemberWithdrawalAllowed(member.getId());
        mfa.consumeSensitive(member, MfaService.SensitiveAction.WITHDRAW);
        jdbc.update("DELETE FROM " + TABLE + " WHERE preparing_member_id=?", member.getId());
        String code = crypto.randomToken();
        LocalDateTime deadline = now().plusMinutes(5);
        jdbc.update("INSERT INTO " + TABLE + """
                 (id, code_digest, status, preparing_member_id, preparing_auth_version, preparing_session_digest, expires_at)
                 VALUES (?,?,'PREPARED',?,?,?,?)
                """, UUID.randomUUID().toString(), codeDigest(code), member.getId(), member.getAuthVersion(), sessionDigest(sessionId), deadline);
        return new Preparation(code, deadline.toInstant(ZoneOffset.UTC));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void beforeWithdrawal(Member member, String sessionId, String code) {
        if (code != null) {
            requireEnabled();
            activate(member, sessionId, code);
        } else if (enabled) {
            mfa.consumeSensitive(member, MfaService.SensitiveAction.WITHDRAW);
        }
        if (retentionEnabled || enabled) {
            jdbc.update("DELETE FROM " + TABLE + " WHERE preparing_member_id=? OR applicant_id=?", member.getId(), member.getId());
        }
    }

    private void activate(Member member, String sessionId, String code) {
        Row row = codeRow(code, now());
        if (row == null || row.request().status() != Status.PREPARED || !member.getId().equals(row.preparingMemberId())
                || !Objects.equals(member.getAuthVersion(), row.preparingAuthVersion()) || sessionId == null
                || !sessionDigest(sessionId).equals(row.preparingSessionDigest())) throw needsProof();
        String snapshot = encode(WithdrawalRecoverySnapshot.capture(jdbc, member.getId(), stores.closedStoreSettings(member.getId())));
        // 탈퇴와 같은 트랜잭션에서 이전 계정과 세션 연결을 지운다.
        jdbc.update("UPDATE " + TABLE + " SET status='AVAILABLE', preparing_member_id=NULL, preparing_auth_version=NULL,"
                + " preparing_session_digest=NULL, snapshot_json=?, expires_at=? WHERE id=?",
                snapshot, now().plusDays(RETENTION_DAYS), row.request().id());
    }

    @Transactional
    public RequestStatus submit(Member authenticated, String code) {
        requireEnabled();
        Member member = lockActive(authenticated.getId());
        if (member.getAuthVersion() != authenticated.getAuthVersion()) throw needsProof();
        LocalDateTime at = now();
        Row row = codeRow(code, at);
        if (row == null) throw unavailable();
        if (row.request().status() == Status.PENDING && member.getId().equals(row.applicantId())) return row.request();
        if (row.request().status() != Status.AVAILABLE) throw unavailable();
        LocalDateTime expiry = LocalDateTime.ofInstant(row.request().expiresAt(), ZoneOffset.UTC);
        LocalDateTime reviewDeadline = at.plusDays(REVIEW_DAYS);
        if (reviewDeadline.isAfter(expiry)) expiry = reviewDeadline;
        jdbc.update("UPDATE " + TABLE + " SET status='PENDING', applicant_id=?, requested_at=?, expires_at=? WHERE id=?",
                member.getId(), at, expiry, row.request().id());
        return new RequestStatus(row.request().id(), Status.PENDING, at.toInstant(ZoneOffset.UTC), null, expiry.toInstant(ZoneOffset.UTC));
    }

    @Transactional(readOnly = true)
    public List<RequestStatus> requests(long memberId) {
        requireEnabled();
        return jdbc.query("SELECT * FROM " + TABLE
                + " WHERE applicant_id=? AND expires_at>? ORDER BY requested_at DESC, id DESC", ROW, memberId, now())
                .stream().map(Row::request).toList();
    }

    @Transactional(readOnly = true)
    public WithdrawalRecoverySnapshot approvedSnapshot(long memberId, UUID id) {
        requireEnabled();
        Row row = jdbc.query("SELECT * FROM " + TABLE
                + " WHERE id=? AND applicant_id=? AND status='APPROVED' AND expires_at>?", ROW, id.toString(), memberId, now())
                .stream().findFirst().orElseThrow(WithdrawalRecoveryService::unavailable);
        return decode(row.snapshotJson());
    }

    @Transactional(readOnly = true)
    public QueuePage queue(Status status, int page) {
        requireAdmin();
        if (status != Status.PENDING && status != Status.APPROVED && status != Status.REJECTED || page < 0 || page > 10_000)
            throw new MemberException("목록 조건을 확인해주세요.", HttpStatus.BAD_REQUEST);
        List<Row> rows = jdbc.query("SELECT * FROM " + TABLE
                + " WHERE status=? AND expires_at>? ORDER BY requested_at DESC, id DESC LIMIT ? OFFSET ?", ROW,
                status.name(), now(), PAGE_SIZE + 1, page * PAGE_SIZE);
        var items = rows.stream().limit(PAGE_SIZE).map(row -> new QueueItem(row.request(), row.applicantId(), row.reviewerId(),
                row.snapshotJson() == null ? 0 : decode(row.snapshotJson()).stores().size())).toList();
        return new QueuePage(items, rows.size() > PAGE_SIZE);
    }

    @Transactional
    public RequestStatus review(UUID id, Decision decision) {
        Member reviewer = requireAdmin();
        Long applicantId = jdbc.query("SELECT applicant_id FROM " + TABLE + " WHERE id=? AND expires_at>?",
                (rs, index) -> rs.getObject(1, Long.class), id.toString(), now()).stream().filter(Objects::nonNull)
                .findFirst().orElseThrow(WithdrawalRecoveryService::unavailable);
        if (reviewer.getId().equals(applicantId))
            throw new MemberException("본인의 복구 신청은 다른 관리자가 검토해야 해요.", HttpStatus.FORBIDDEN);
        // 신청 계정 탈퇴와 같은 순서로 회원 행을 먼저 잠근다.
        lockActive(applicantId);
        LocalDateTime at = now();
        var row = jdbc.query("SELECT * FROM " + TABLE + " WHERE id=? AND applicant_id=? AND expires_at>? FOR UPDATE",
                ROW, id.toString(), applicantId, at).stream().findFirst().orElseThrow(WithdrawalRecoveryService::unavailable);
        Status next = decision == Decision.APPROVE ? Status.APPROVED : Status.REJECTED;
        if (row.request().status() == next) return row.request();
        if (row.request().status() != Status.PENDING)
            throw new MemberException("이미 처리한 복구 신청이에요.", HttpStatus.CONFLICT);
        jdbc.update("UPDATE " + TABLE + " SET status=?, reviewer_id=?, reviewed_at=?, code_digest=NULL, snapshot_json=? WHERE id=?",
                next.name(), reviewer.getId(), at, next == Status.APPROVED ? row.snapshotJson() : null, id.toString());
        return new RequestStatus(id.toString(), next, row.request().requestedAt(), at.toInstant(ZoneOffset.UTC), row.request().expiresAt());
    }

    @kr.it.reserve.global.scheduling.SharedSweep("withdrawal-retention")
    @Scheduled(fixedDelayString = "${reserve.withdrawal-recovery.purge-interval-ms:60000}")
    public void purgeExpired() {
        if (!retentionEnabled && !enabled) return;
        LocalDateTime cutoff = now();
        var ids = jdbc.queryForList("SELECT id FROM " + TABLE + " WHERE expires_at<=? ORDER BY expires_at, id LIMIT 200",
                String.class, cutoff);
        if (!ids.isEmpty()) jdbc.batchUpdate("DELETE FROM " + TABLE + " WHERE id=? AND expires_at<=?",
                ids.stream().map(id -> new Object[]{id, cutoff}).toList());
    }

    private Member requireAdmin() {
        requireEnabled();
        Member member = SecurityUtil.getCurrentMember();
        if (!member.isAdmin() || !MfaPolicy.strong(SecurityUtil.getLoginMethod()))
            throw new MemberException("관리자 권한과 추가 인증이 필요해요.", HttpStatus.FORBIDDEN);
        return member;
    }

    private Member lockActive(Long id) {
        return members.findActiveByIdForUpdate(id).filter(member -> !member.isSuspended())
                .orElseThrow(WithdrawalRecoveryService::unavailable);
    }

    private Row codeRow(String code, LocalDateTime at) {
        if (code == null || !code.matches("[A-Za-z0-9_-]{43}")) return null;
        return jdbc.query("SELECT * FROM " + TABLE + " WHERE code_digest=? AND expires_at>? FOR UPDATE",
                ROW, codeDigest(code), at).stream().findFirst().orElse(null);
    }

    private void requireEnabled() {
        if (!enabled) throw new MemberException("현재 복구 신청을 받을 수 없어요.", HttpStatus.NOT_FOUND);
    }

    private static MemberException needsProof() {
        return new MemberException("탈퇴 전 본인 확인과 복구코드를 다시 확인해주세요.", HttpStatus.PRECONDITION_REQUIRED);
    }

    private static MemberException unavailable() {
        return new MemberException("사용할 수 없는 복구 요청이에요. 복구코드와 보관 기한을 확인해주세요.", HttpStatus.NOT_FOUND);
    }

    private String encode(WithdrawalRecoverySnapshot snapshot) {
        try { return mapper.writeValueAsString(snapshot); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Withdrawal recovery snapshot could not be saved", failure); }
    }

    private WithdrawalRecoverySnapshot decode(String snapshot) {
        try { return mapper.readValue(snapshot, WithdrawalRecoverySnapshot.class); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Withdrawal recovery snapshot could not be read", failure); }
    }

    private static String codeDigest(String code) { return MfaCrypto.digest("reserve:withdrawal-recovery:" + code); }
    private static String sessionDigest(String sid) { return MfaCrypto.digest("reserve:withdrawal-session:" + sid); }
    private static LocalDateTime now() { return LocalDateTime.now(Clock.systemUTC()); }
    private static Instant instant(ResultSet rs, String column) throws SQLException {
        LocalDateTime value = rs.getObject(column, LocalDateTime.class);
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }
}
