package kr.it.reserve.global.outbox;

/** 작업 내용과 권한은 항상 DB에서 다시 확인한다. */
public record OutboxSignal(Kind kind, long taskId) {
    public enum Kind { NOTIFICATION, FILE_DELETION, OAUTH_UNLINK }
}
