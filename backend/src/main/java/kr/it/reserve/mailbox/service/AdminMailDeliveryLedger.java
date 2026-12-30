package kr.it.reserve.mailbox.service;

import kr.it.reserve.global.error.BusinessException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Optional;
import java.util.function.Supplier;

@Slf4j
@Component
public class AdminMailDeliveryLedger {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate independent;
    private final boolean enabled;

    public AdminMailDeliveryLedger(JdbcTemplate jdbc, PlatformTransactionManager transactions,
                                  @Value("${reserve.mail.delivery-ledger-enabled:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.enabled = enabled;
        independent = new TransactionTemplate(transactions);
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    static final class Attempt {
        private boolean enteredTransport;

        void enterTransport() { enteredTransport = true; }
    }

    private record Delivery(String fingerprint, String state) {}

    Optional<Attempt> begin(String key, Supplier<String> contentFingerprint) {
        return begin(key, false, contentFingerprint);
    }

    Optional<Attempt> begin(String key, boolean marketing, Supplier<String> contentFingerprint) {
        if (!enabled) return Optional.of(new Attempt());
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException("Mail delivery requires an active transaction");
        }
        String fingerprint = contentFingerprint.get();
        try {
            // 먼저 커밋하여 메일 서버가 수신한 뒤 앱 트랜잭션이 실패해도 같은 작업을 다시 보내지 않는다.
            independent.executeWithoutResult(status -> jdbc.update("""
                    INSERT INTO admin_mail_delivery(request_key, content_sha256, state, updated_at)
                    VALUES (?, ?, 'SENDING', CURRENT_TIMESTAMP)
                    """, key, fingerprint));
        } catch (DuplicateKeyException duplicate) {
            if (!resumeUnsent(key, fingerprint, marketing)) return Optional.empty();
        }

        Attempt attempt = new Attempt();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                finish(key, status, attempt.enteredTransport, marketing);
            }
        });
        return Optional.of(attempt);
    }

    private boolean resumeUnsent(String key, String fingerprint, boolean marketing) {
        return Boolean.TRUE.equals(independent.execute(status -> {
            // 공급자에 넘기지 않은 같은 광고 요청만 한 번에 한 실행자가 이어받아요.
            if (marketing && jdbc.update("""
                    UPDATE admin_mail_delivery SET state = 'SENDING', updated_at = CURRENT_TIMESTAMP
                    WHERE request_key = ? AND content_sha256 = ? AND state = 'UNSENT'
                    """, key, fingerprint) == 1) return true;
            Delivery existing = jdbc.query("""
                    SELECT content_sha256, state FROM admin_mail_delivery WHERE request_key = ?
                    """, (row, index) -> new Delivery(row.getString(1), row.getString(2)), key).stream().findFirst().orElse(null);
            if (existing == null) {
                throw new BusinessException("메일 발송을 다시 시도해주세요.", HttpStatus.CONFLICT);
            }
            if (!existing.fingerprint().equals(fingerprint)) {
                throw new BusinessException(marketing ? "이 발송 요청에 저장된 메일 내용이나 수신 정보가 달라요."
                        : "이 발송 요청에 저장된 메일 내용이 달라요.", HttpStatus.CONFLICT);
            }
            if (existing.state().equals("SENT")) return false;
            throw new BusinessException("이 메일의 발송이 확인 중이에요. 보낸 메일함과 메일 공급자의 발송 내역을 확인해주세요.",
                    HttpStatus.CONFLICT);
        }));
    }

    private void finish(String key, int status, boolean enteredTransport, boolean marketing) {
        try {
            independent.executeWithoutResult(transaction -> {
                if (!enteredTransport && !marketing) {
                    jdbc.update("DELETE FROM admin_mail_delivery WHERE request_key = ? AND state = 'SENDING'", key);
                    return;
                }
                String state = !enteredTransport ? "UNSENT"
                        : status == TransactionSynchronization.STATUS_COMMITTED ? "SENT" : "UNCERTAIN";
                jdbc.update("""
                        UPDATE admin_mail_delivery SET state = ?, updated_at = CURRENT_TIMESTAMP
                        WHERE request_key = ? AND state = 'SENDING'
                        """, state, key);
            });
        } catch (RuntimeException failure) {
            log.warn("Mail delivery result could not be persisted: errorType={}", failure.getClass().getSimpleName());
        }
    }
}
