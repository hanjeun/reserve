package kr.it.reserve.file.service;

import io.sentry.Scope;
import io.sentry.ScopeType;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import kr.it.reserve.file.entity.FileDeletionTask;
import kr.it.reserve.file.repository.FileDeletionTaskRepository;
import kr.it.reserve.global.outbox.OutboxHandlers;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.time.LocalDateTime;

/** 항목 하나를 독립 트랜잭션으로 처리해 한 파일 실패가 다른 파일의 삭제를 막지 않게 한다. */
@Service
@RequiredArgsConstructor
@Slf4j
public class FileDeletionTaskProcessor implements OutboxHandlers.FileDeletion {

    private final FileDeletionTaskRepository taskRepository;
    private final FileStorageService fileStorageService;

    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void process(Long taskId, LocalDateTime now) {
        FileDeletionTask task = taskRepository.findByIdForUpdate(taskId).orElse(null);
        if (task == null || !task.canAttempt(now)) return;

        try {
            fileStorageService.deleteFileRequired(task.getTarget());
            task.markCompleted(now);
            log.info("Queued file deletion completed: taskId={}", taskId);
        } catch (Exception e) {
            String permanentReason = permanentReason(e);
            String errorType = permanentReason == null ? e.getClass().getSimpleName() : permanentReason;
            if (task.markFailed(now, errorType, permanentReason != null)) {
                int attempts = task.getAttemptCount();
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCommit() { alert(taskId, attempts, errorType); }
                });
            } else {
                log.warn("Queued file deletion failed: taskId={}, errorType={}", taskId, errorType);
            }
        }
    }

    private static String permanentReason(Exception failure) {
        if (!(failure instanceof S3Exception s3) || s3.statusCode() == 429 || s3.statusCode() >= 500) return null;
        String code = s3.awsErrorDetails() == null ? null : s3.awsErrorDetails().errorCode();
        return switch (code == null ? "" : code) {
            case "NoSuchBucket" -> "S3_BUCKET_NOT_FOUND";
            case "InvalidAccessKeyId", "SignatureDoesNotMatch", "AuthorizationHeaderMalformed",
                 "InvalidSecurity", "InvalidToken", "ExpiredToken", "AccessDenied" -> "S3_AUTHORIZATION";
            case "RequestTimeTooSkewed", "RequestExpired", "SlowDown", "Throttling" -> null;
            default -> s3.statusCode() == 401 || s3.statusCode() == 403 ? "S3_AUTHORIZATION" : null;
        };
    }

    private static void alert(Long taskId, int attempts, String errorType) {
        log.error("Queued file deletion requires review: taskId={}, attempts={}, errorType={}", taskId, attempts, errorType);
        if (!Sentry.isEnabled()) return;
        try {
            Sentry.getCurrentScopes().configureScope(ScopeType.COMBINED, configured -> {
                var scope = new Scope(configured.getOptions());
                scope.setTag("reason", errorType);
                configured.getClient().captureMessage("Queued file deletion requires review", SentryLevel.ERROR, scope);
            });
        } catch (RuntimeException unavailable) {
            log.warn("File deletion alert delivery unavailable: errorType={}", unavailable.getClass().getSimpleName());
        }
    }
}
