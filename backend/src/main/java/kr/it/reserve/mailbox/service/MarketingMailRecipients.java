package kr.it.reserve.mailbox.service;

import kr.it.reserve.global.common.EmailAddress;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

// 단건과 대량 발송 모두 회원 상태와 마지막 동의 이력이 일치해야 해요.
@Component
public class MarketingMailRecipients {
    public record Consent(long memberId, long historyId, String addressVersion) {}

    public static boolean verifiedAddressVersion(String value) {
        if (value == null || value.length() != 36) return false;
        try {
            var id = java.util.UUID.fromString(value);
            return id.version() == 4 && id.toString().equals(value);
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    public interface Evidence {
        boolean localOnly();
        boolean verified(Consent consent, String email, LocalDateTime recorded, LocalDate agreed, LocalDate due, byte[] tag);
    }

    private static final String BASIC = """
            SELECT m.email, m.member_id, h.marketing_consent_history_id, m.mail_address_version
            FROM member m JOIN marketing_consent_history h ON h.member_id = m.member_id
            """;
    private static final String WITH_NOTICE = """
            SELECT m.email, m.member_id, h.marketing_consent_history_id,
                   h.created_at, n.consent_on, n.due_on, n.recipient_tag, m.mail_address_version
            FROM member m JOIN marketing_consent_history h ON h.member_id = m.member_id
            JOIN marketing_consent_notice n ON n.history_id = h.marketing_consent_history_id
                AND n.local_only = :localOnly AND n.state IN ('WAITING','SENDING') AND n.recipient_tag IS NOT NULL
            """;
    private static final String CURRENT = """
            WHERE m.email IN (:addresses) AND m.deleted_at IS NULL AND m.marketing_agreed = TRUE
              AND m.terms_agreed = TRUE AND m.account_recovery_digest IS NULL AND m.mail_address_version IS NOT NULL
              AND (m.status = 'ACTIVE' OR (m.status = 'SUSPENDED' AND m.suspended_until < :current))
              AND h.marketing_consent_history_id = (SELECT MAX(x.marketing_consent_history_id)
                  FROM marketing_consent_history x WHERE x.member_id = m.member_id)
              AND h.agreed = TRUE
            """;

    private final NamedParameterJdbcTemplate named;
    private final Evidence evidence;

    public MarketingMailRecipients(JdbcTemplate db) {
        this(db, Optional.empty());
    }

    @Autowired
    public MarketingMailRecipients(JdbcTemplate db, Optional<Evidence> evidence) {
        named = new NamedParameterJdbcTemplate(db);
        this.evidence = evidence.orElse(null);
    }

    public boolean allows(String email) {
        return consent(email).isPresent();
    }

    public boolean requiresEvidence() {
        return evidence != null;
    }

    Optional<Consent> consent(String email) {
        if (email == null || email.isBlank()) return Optional.empty();
        String key = EmailAddress.normalize(email);
        return Optional.ofNullable(current(List.of(key), System.currentTimeMillis()).get(key));
    }

    // 접수 트랜잭션의 이전 스냅샷과 분리해 전송 직전의 커밋만 읽고 연결을 반환해요.
    @Transactional(propagation = Propagation.REQUIRES_NEW, readOnly = true)
    public boolean stillAllows(String email, Consent original) {
        return consent(email).filter(original::equals).isPresent();
    }

    public Map<String, Consent> current(List<String> addresses, long now) {
        if (addresses.isEmpty()) return Map.of();
        var result = new HashMap<String, Consent>();
        var current = LocalDateTime.ofInstant(Instant.ofEpochMilli(now), ZoneId.systemDefault());
        // 비활성 환경에는 안내 표가 없어요. 활성 환경은 대량 접수도 한 번에 증빙까지 조회해요.
        String query = (evidence == null ? BASIC : WITH_NOTICE) + CURRENT;
        named.query(query, Map.of("addresses", addresses, "current", current,
                "localOnly", evidence != null && evidence.localOnly()), rs -> {
            String address = rs.getString(1);
            // 조회 키와 달리 동의 증빙 검증에는 가입 당시의 주소 표기를 유지해요.
            String email = address.toLowerCase(Locale.ROOT);
            if (email.endsWith(".local") || email.endsWith(".invalid")) return;
            String version = rs.getString("mail_address_version");
            if (!verifiedAddressVersion(version)) return;
            var consent = new Consent(rs.getLong(2), rs.getLong(3), version);
            if (evidence != null && !evidence.verified(consent, address, rs.getObject(4, LocalDateTime.class),
                    rs.getObject(5, LocalDate.class), rs.getObject(6, LocalDate.class), rs.getBytes(7))) return;
            result.put(email, consent);
        });
        return result;
    }
}
