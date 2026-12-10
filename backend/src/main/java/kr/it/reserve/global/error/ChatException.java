package kr.it.reserve.global.error;

import org.springframework.http.HttpStatus;

public class ChatException extends BusinessException {

    public ChatException(String message) {
        super(message, HttpStatus.BAD_REQUEST);
    }

    public ChatException(String message, HttpStatus status) {
        super(message, status);
    }

    public static ChatException aiUnavailable() {
        return new ChatException("AI 도우미를 지금 사용할 수 없어요.", HttpStatus.SERVICE_UNAVAILABLE);
    }
}
