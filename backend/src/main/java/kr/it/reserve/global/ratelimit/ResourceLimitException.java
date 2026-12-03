package kr.it.reserve.global.ratelimit;

import kr.it.reserve.global.error.BusinessException;
import org.springframework.http.HttpStatus;

public final class ResourceLimitException extends BusinessException {
    private final long retryAfterSeconds;

    private ResourceLimitException(String message, HttpStatus status, long retryAfterSeconds) {
        super(message, status);
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public static ResourceLimitException exceeded(String operation, long retryAfterMillis) {
        long seconds = Math.ceilDiv(retryAfterMillis, 1_000);
        String wait = seconds + "초";
        if (seconds >= 3600) {
            wait = "약 " + Math.ceilDiv(seconds, 3600) + "시간";
        } else if (seconds >= 60) {
            wait = "약 " + Math.ceilDiv(seconds, 60) + "분";
        }
        return new ResourceLimitException(operation + " 한도에 도달했어요. " + wait + " 후 다시 시도해주세요.",
                HttpStatus.TOO_MANY_REQUESTS, seconds);
    }

    static ResourceLimitException unavailable() {
        return new ResourceLimitException("요청 한도를 확인하고 있어요. 잠시 후 다시 시도해주세요.",
                HttpStatus.SERVICE_UNAVAILABLE, 5);
    }

    public long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
