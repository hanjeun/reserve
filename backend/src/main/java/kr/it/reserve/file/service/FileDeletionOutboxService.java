package kr.it.reserve.file.service;

import kr.it.reserve.file.entity.FileDeletionTask;
import kr.it.reserve.file.repository.FileDeletionTaskRepository;
import kr.it.reserve.global.outbox.OutboxSignal;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.HexFormat;

@Service
@RequiredArgsConstructor
public class FileDeletionOutboxService {
    private static final String STAGED = "UNATTACHED_UPLOAD";

    private final FileDeletionTaskRepository taskRepository;
    private final ApplicationEventPublisher events;

    // 파일을 보내기 전에 복구 기한을 기록해 프로세스가 멈춰도 미연결 파일을 회수해요.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void reserveUpload(String key) {
        taskRepository.save(FileDeletionTask.pending(key, sha256(key), STAGED, null,
                LocalDateTime.now(Clock.systemDefaultZone()).plusHours(1)));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void attachUpload(String key) {
        // 연결은 사용자 변경과 같은 트랜잭션에서만 확정해요.
        removePendingUpload(key);
    }

    // 실패한 업로드는 모든 객체의 삭제가 확인된 뒤에만 별도로 정산해요.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void forgetDeletedUpload(String key) {
        removePendingUpload(key);
    }

    private void removePendingUpload(String key) {
        FileDeletionTask task = taskRepository.lockByTargetHash(sha256(key))
                .orElseThrow(() -> new IllegalStateException("Missing upload reservation"));
        if (!STAGED.equals(task.getSourceType()) || !key.equals(task.getTarget())
                || task.getStatus() != FileDeletionTask.Status.PENDING
                || task.canAttempt(LocalDateTime.now(Clock.systemDefaultZone()))) {
            throw new IllegalStateException("Upload reservation expired");
        }
        taskRepository.delete(task);
    }

    /** 실제 삭제는 업무 트랜잭션이 커밋된 뒤에만 시도한다. */
    @Transactional
    public void enqueue(String target, String sourceType, Long sourceId) {
        if (target == null || target.isBlank()) return;

        String hash = sha256(target);
        if (taskRepository.findByTargetHash(hash).isPresent()) return;

        var task = taskRepository.save(FileDeletionTask.pending(
                target,
                hash,
                sourceType,
                sourceId,
                LocalDateTime.now(Clock.systemDefaultZone())));
        events.publishEvent(new OutboxSignal(OutboxSignal.Kind.FILE_DELETION, task.getId()));
    }

    private String sha256(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }
}
