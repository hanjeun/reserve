package kr.it.reserve.file;

import kr.it.reserve.file.entity.FileDeletionTask;
import kr.it.reserve.file.repository.FileDeletionTaskRepository;
import kr.it.reserve.file.service.FileDeletionTaskProcessor;
import kr.it.reserve.file.service.FileStorageService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.awscore.exception.AwsErrorDetails;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.time.LocalDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class FileDeletionTaskProcessorTest {
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 7, 1, 0, 0);
    private static final String TARGET = "users/1/profile.png";
    private final FileDeletionTask task = FileDeletionTask.pending(TARGET, "hash", "PROFILE", 1L, NOW);
    private final FileDeletionTaskRepository tasks = mock(FileDeletionTaskRepository.class);
    private final FileStorageService storage = mock(FileStorageService.class);
    private final FileDeletionTaskProcessor processor = new FileDeletionTaskProcessor(tasks, storage);

    @BeforeEach
    void startTransaction() {
        when(tasks.findByIdForUpdate(1L)).thenReturn(Optional.of(task));
        TransactionSynchronizationManager.initSynchronization();
    }

    @AfterEach
    void endTransaction() {
        TransactionSynchronizationManager.clearSynchronization();
    }

    private void failDeletion(int status, String code) {
        doThrow(S3Exception.builder().statusCode(status)
                .awsErrorDetails(AwsErrorDetails.builder().errorCode(code).build()).build())
                .when(storage).deleteFileRequired(TARGET);
    }

    @ParameterizedTest
    @CsvSource({"401,,S3_AUTHORIZATION", "403,AccessDenied,S3_AUTHORIZATION",
            "400,AuthorizationHeaderMalformed,S3_AUTHORIZATION", "404,NoSuchBucket,S3_BUCKET_NOT_FOUND"})
    void permanentFailureHoldsTargetAndRegistersOnePostCommitAlert(int status, String code, String reason) {
        failDeletion(status, code);
        processor.process(1L, NOW);
        processor.process(1L, NOW.plusYears(20));

        verify(storage).deleteFileRequired(TARGET);
        assertThat(task.getTarget()).isEqualTo(TARGET);
        assertThat(task.getStatus()).isEqualTo(FileDeletionTask.Status.FAILED);
        assertThat(task.getLastErrorType()).isEqualTo(reason);
        assertThat(task.getAttemptCount()).isOne();
        assertThat(task.getNextAttemptAt()).isEqualTo(LocalDateTime.of(9999, 12, 31, 0, 0));
        assertThat(TransactionSynchronizationManager.getSynchronizations()).hasSize(1);
    }

    @ParameterizedTest
    @CsvSource({"429,SlowDown", "503,ServiceUnavailable", "403,RequestTimeTooSkewed", "404,"})
    void transientFailureBacksOffAndHoldsAfterEightAttempts(int status, String code) {
        failDeletion(status, code);
        LocalDateTime due = NOW;
        for (int attempt = 1; attempt < 8; attempt++) {
            processor.process(1L, due);
            assertThat(task.getNextAttemptAt()).isEqualTo(due.plusMinutes(1L << attempt));
            due = task.getNextAttemptAt();
            processor.process(1L, due.minusSeconds(1));
        }
        assertThat(TransactionSynchronizationManager.getSynchronizations()).isEmpty();
        processor.process(1L, due);
        processor.process(1L, due.plusYears(20));

        verify(storage, times(8)).deleteFileRequired(TARGET);
        assertThat(task.getTarget()).isEqualTo(TARGET);
        assertThat(task.getAttemptCount()).isEqualTo(8);
        assertThat(task.canAttempt(due.plusYears(20))).isFalse();
        assertThat(TransactionSynchronizationManager.getSynchronizations()).hasSize(1);
    }

    @Test
    void legacyFailedRowCanCompleteOnItsNextDueAttempt() {
        ReflectionTestUtils.setField(task, "status", FileDeletionTask.Status.FAILED);
        ReflectionTestUtils.setField(task, "attemptCount", 19);
        ReflectionTestUtils.setField(task, "lastErrorType", "S3Exception");
        processor.process(1L, NOW);

        assertThat(task.getStatus()).isEqualTo(FileDeletionTask.Status.COMPLETED);
        assertThat(task.getTarget()).isNull();
        assertThat(TransactionSynchronizationManager.getSynchronizations()).isEmpty();
    }
}
