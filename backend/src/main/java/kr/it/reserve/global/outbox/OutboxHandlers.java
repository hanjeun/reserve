package kr.it.reserve.global.outbox;

import java.time.LocalDateTime;

/** 동일한 작업 번호라도 다른 도메인의 처리기로 전달되지 않게 구분한다. */
public final class OutboxHandlers {
    private OutboxHandlers() {}

    @FunctionalInterface
    public interface Notification {
        void dispatchOne(long taskId);
    }

    @FunctionalInterface
    public interface FileDeletion {
        void process(Long taskId, LocalDateTime now);
    }

    @FunctionalInterface
    public interface OAuthUnlink {
        void process(Long taskId, LocalDateTime now);
    }
}
