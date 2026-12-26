package kr.it.reserve.payment.service;

import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.mfa.MfaCrypto;
import kr.it.reserve.member.mfa.MfaService;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.store.repository.StoreRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;

@Service
public class TestSettlementAccountService {
    private static final int MAX_FAILURES = 3;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcClient jdbc;
    private final MfaService mfa;
    private final MemberRepository members;
    private final StoreRepository stores;
    private final boolean enabled;

    public TestSettlementAccountService(JdbcClient jdbc, MfaService mfa, MemberRepository members, StoreRepository stores,
            Environment environment, @Value("${reserve.settlement.test-enabled:false}") boolean settlementEnabled,
            @Value("${reserve.settlement.test-account-enabled:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.mfa = mfa;
        this.members = members;
        this.stores = stores;
        this.enabled = enabled && settlementEnabled && environment.acceptsProfiles(Profiles.of("local", "test"));
    }

    public record Account(String verificationId, String bankName, String maskedNumber, Instant verifiedAt) {}
    public record Challenge(UUID id, String testDepositCode, Instant expiresAt) {
        @Override public String toString() { return "Challenge[redacted]"; }
    }
    record Verified(String verificationId, String lastFour, LocalDateTime verifiedAt) {
        Account view() { return new Account(verificationId, "테스트 은행", "•••• ••" + lastFour, verifiedAt.toInstant(ZoneOffset.UTC)); }
    }
    private record Pending(String codeDigest, String lastFour, LocalDateTime expiresAt, int failures) {}

    public boolean enabled() { return enabled; }

    @Transactional(readOnly = true)
    public Account account(long storeId, Member actor) {
        requireEnabled();
        checkOwner(storeId, actor);
        var current = members.findByIdAndDeletedAtIsNull(actor.getId())
                .filter(member -> permitted(member) && member.getAuthVersion() == actor.getAuthVersion())
                .orElseThrow(TestSettlementAccountService::forbidden);
        return findVerified(storeId, current.getId(), false).map(Verified::view).orElse(null);
    }

    @Transactional
    public Challenge start(long storeId, Member actor, String sessionId, String bank, String account, String holder) {
        requireEnabled();
        String binding = sessionBinding(sessionId);
        checkOwner(storeId, actor);
        lockOwner(storeId, actor);
        // TEST 상점의 합성 계좌만 받아 실제 계좌번호가 시험 원장에 들어오지 않게 해요.
        if (!"TEST".equals(bank) || !account.matches("000000000[12]") || !"테스트 예금주".equals(holder.strip()))
            throw new PaymentException("테스트 은행의 예금주와 계좌번호를 확인해주세요.", HttpStatus.UNPROCESSABLE_ENTITY);
        var proof = mfa.consumeSensitive(actor, MfaService.SensitiveAction.SETTLEMENT);
        if (!proof.strong()) throw new PaymentException("계좌를 등록하려면 추가 인증을 마쳐주세요.", HttpStatus.PRECONDITION_REQUIRED);
        var id = UUID.randomUUID();
        String code = String.valueOf(100_000 + RANDOM.nextInt(900_000));
        LocalDateTime expiresAt = LocalDateTime.now(ZoneOffset.UTC).plusMinutes(5).truncatedTo(ChronoUnit.MICROS);
        clearChallenge(storeId);
        jdbc.sql("""
                INSERT INTO test_settlement_account_challenge
                  (store_id, owner_id, challenge_id, session_digest, code_digest, last_four, expires_at)
                VALUES (:store, :owner, :challenge, :session, :digest, :lastFour, :expiresAt)
                """).param("store", storeId).param("owner", actor.getId()).param("challenge", id.toString())
                .param("session", binding).param("digest", codeDigest(id, code))
                .param("lastFour", account.substring(account.length() - 4)).param("expiresAt", expiresAt).update();
        return new Challenge(id, code, expiresAt.toInstant(ZoneOffset.UTC));
    }

    @Transactional(noRollbackFor = IncorrectCode.class)
    public Account verify(long storeId, Member actor, String sessionId, UUID challengeId, String code) {
        requireEnabled();
        String binding = sessionBinding(sessionId);
        lockOwner(storeId, actor);
        var pending = jdbc.sql("""
                SELECT code_digest, last_four, expires_at, failures FROM test_settlement_account_challenge
                WHERE store_id = :store AND owner_id = :owner AND challenge_id = :challenge AND session_digest = :session FOR UPDATE
                """).param("store", storeId).param("owner", actor.getId()).param("challenge", challengeId.toString())
                .param("session", binding).query(Pending.class).optional().orElseThrow(TestSettlementAccountService::expired);
        var now = LocalDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        if (!pending.expiresAt().isAfter(now) || pending.failures() >= MAX_FAILURES) throw expired();
        if (!MessageDigest.isEqual(pending.codeDigest().getBytes(StandardCharsets.US_ASCII),
                codeDigest(challengeId, code).getBytes(StandardCharsets.US_ASCII))) {
            jdbc.sql("UPDATE test_settlement_account_challenge SET failures = failures + 1 WHERE store_id = :store")
                    .param("store", storeId).update();
            throw new IncorrectCode(MAX_FAILURES - pending.failures() - 1);
        }
        String version = UUID.randomUUID().toString();
        jdbc.sql("DELETE FROM test_settlement_account WHERE store_id = :store").param("store", storeId).update();
        jdbc.sql("""
                INSERT INTO test_settlement_account (store_id, owner_id, verification_id, last_four, verified_at)
                VALUES (:store, :owner, :version, :lastFour, :now)
                """).param("store", storeId).param("owner", actor.getId()).param("version", version)
                .param("lastFour", pending.lastFour()).param("now", now).update();
        clearChallenge(storeId);
        return new Verified(version, pending.lastFour(), now).view();
    }

    Verified requireCurrent(long storeId, long ownerId, UUID expected, boolean lock) {
        if (!enabled) return null;
        var account = findVerified(storeId, ownerId, lock).orElseThrow(() -> new PaymentException(
                "TEST 정산 계좌의 인증을 먼저 완료해주세요.", HttpStatus.PRECONDITION_REQUIRED));
        if (expected == null || !account.verificationId().equals(expected.toString()))
            throw new PaymentException("정산 계좌가 바뀌었어요. 계좌를 다시 확인해주세요.", HttpStatus.CONFLICT);
        return account;
    }

    void recordDestination(String payoutKey, Verified account) {
        int updated = jdbc.sql("""
                UPDATE test_settlement_payout SET account_verification_id = :id, account_last_four = :lastFour
                WHERE request_key = :key AND account_verification_id IS NULL
                """).param("key", payoutKey).param("id", account.verificationId()).param("lastFour", account.lastFour()).update();
        if (updated != 1) throw new IllegalStateException("TEST payout requires one verified destination");
    }

    private Optional<Verified> findVerified(long storeId, long ownerId, boolean lock) {
        return jdbc.sql("SELECT verification_id, last_four, verified_at FROM test_settlement_account "
                + "WHERE store_id = :store AND owner_id = :owner" + (lock ? " FOR UPDATE" : ""))
                .param("store", storeId).param("owner", ownerId).query(Verified.class).optional();
    }

    private void lockOwner(long storeId, Member actor) {
        members.findActiveByIdForUpdate(actor.getId()).filter(member -> permitted(member) && member.getAuthVersion() == actor.getAuthVersion())
                .orElseThrow(TestSettlementAccountService::forbidden);
        stores.findByIdForUpdate(storeId).filter(store -> store.getDeletedAt() == null && store.getOwner().getId().equals(actor.getId()))
                .orElseThrow(TestSettlementAccountService::forbidden);
    }

    private void checkOwner(long storeId, Member actor) {
        if (!permitted(actor) || !stores.existsByIdAndOwnerIdAndDeletedAtIsNull(storeId, actor.getId())) throw forbidden();
    }

    private void clearChallenge(long storeId) {
        jdbc.sql("DELETE FROM test_settlement_account_challenge WHERE store_id = :store").param("store", storeId).update();
    }

    private static boolean permitted(Member actor) {
        return actor != null && !actor.isDeleted() && !actor.isSuspended() && actor.isTermsAgreed() && (actor.isBusiness() || actor.isAdmin());
    }

    private static String sessionBinding(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) throw forbidden();
        return MfaCrypto.digest(sessionId);
    }

    private static String codeDigest(UUID challenge, String code) { return MfaCrypto.digest(challenge + ":" + code); }
    private static PaymentException forbidden() { return new PaymentException("본인 가게의 정산 계좌를 관리할 수 있어요.", HttpStatus.FORBIDDEN); }
    private static PaymentException expired() { return new PaymentException("본인 확인 후 TEST 입금 인증을 다시 시작해주세요.", HttpStatus.GONE); }
    private void requireEnabled() { if (!enabled) throw new PaymentException("TEST 계좌 등록을 준비하고 있어요.", HttpStatus.NOT_FOUND); }

    private static final class IncorrectCode extends PaymentException {
        private IncorrectCode(int remaining) {
            super(remaining > 0 ? "TEST 입금 코드가 달라요. 남은 시도는 " + remaining + "회예요."
                    : "입금 코드 입력 횟수를 다 썼어요. 인증을 다시 시작해주세요.",
                    remaining > 0 ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.GONE);
        }
    }
}
