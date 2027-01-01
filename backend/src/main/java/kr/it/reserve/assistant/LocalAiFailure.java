package kr.it.reserve.assistant;

import kr.it.reserve.global.error.BusinessException;
import org.springframework.http.HttpStatus;

import static org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

final class LocalAiFailure extends BusinessException {
    enum Reason {
        LOCATION_PROTECTED(HttpStatus.BAD_REQUEST, "위치 좌표가 포함된 내용은 외부 AI에 보낼 수 없어요. 좌표와 지도 링크를 빼고 새 대화에서 질문해주세요."),
        TURN_RUNNING(HttpStatus.CONFLICT, "같은 요청을 처리하고 있어요. 응답이 도착할 때까지 기다려주세요."),
        TURN_DUPLICATE(HttpStatus.CONFLICT, "이미 접수한 요청이에요. 대화에서 답변 상태를 확인해주세요."),
        TURN_STOPPED(HttpStatus.CONFLICT, "답변을 중지했어요."),
        LOCAL_BUSY(TOO_MANY_REQUESTS, "먼저 보낸 질문을 처리하고 있어요. 답변이 끝나면 다시 보내주세요."),
        TURN_RATE(TOO_MANY_REQUESTS, "짧은 시간에 질문을 너무 자주 보냈어요. 잠시 후 다시 보내주세요."),
        LOCAL_MINUTE(TOO_MANY_REQUESTS, "예약과 안내 조회는 최근 1분에 %d건까지 할 수 있어요.".formatted(LocalAiTurnLimits.CHECKS_PER_MINUTE)),
        LOCAL_DAY(TOO_MANY_REQUESTS, "최근 24시간의 예약과 안내 조회가 20건에 도달했어요."),
        LOCAL_MONTH(TOO_MANY_REQUESTS, "이번 달의 예약과 안내 조회가 300건에 도달했어요."),
        PROVIDER_MINUTE(TOO_MANY_REQUESTS, "AI 모델이 필요한 질문은 최근 1분에 %d건까지 보낼 수 있어요.".formatted(LocalAiTurnLimits.PROVIDER_PER_MINUTE)),
        PROVIDER_DAY(TOO_MANY_REQUESTS, "최근 24시간의 AI 모델 요청이 20건에 도달했어요."),
        PROVIDER_MONTH(TOO_MANY_REQUESTS, "이번 달의 전체 AI 모델 요청이 300건에 도달했어요."),
        PROVIDER_RATE(SERVICE_UNAVAILABLE, "AI 공급사의 요청 속도 제한에 걸렸어요. 잠시 후 다시 시도해주세요."),
        PROVIDER_CREDITS(SERVICE_UNAVAILABLE, "AI 공급사의 API 크레딧이 소진됐어요."),
        PROVIDER_QUOTA(SERVICE_UNAVAILABLE, "AI 공급사의 사용량이나 결제 한도에 걸렸어요."),
        PROVIDER_MAINTENANCE(SERVICE_UNAVAILABLE, "AI 답변 기능을 점검하고 있어요. 잠시 후 다시 시도해주세요."),
        PROVIDER_PAUSED(SERVICE_UNAVAILABLE, "AI 답변 기능을 점검하고 있어요."),
        PROVIDER_REQUEST(SERVICE_UNAVAILABLE, "AI 공급사에서 요청을 받아들이지 않았어요."),
        PROVIDER_UNAVAILABLE(SERVICE_UNAVAILABLE, "AI 공급사에서 답변을 처리하지 못했어요."),
        PROVIDER_CONNECTION(SERVICE_UNAVAILABLE, "AI 공급사와 연결이 끊겨 답변을 받지 못했어요."),
        PROVIDER_RESPONSE(SERVICE_UNAVAILABLE, "AI 답변 형식을 확인할 수 없어 표시하지 못했어요."),
        MODEL_TIMEOUT(SERVICE_UNAVAILABLE, "AI 답변을 기다리는 시간이 길어져 요청을 중지했어요."),
        LIMIT_UNAVAILABLE(SERVICE_UNAVAILABLE, "AI 사용 한도를 확인할 수 없어요. 잠시 후 다시 확인해주세요."),
        CREDIT_FIVE_HOURS(TOO_MANY_REQUESTS, "최근 5시간의 AI 크레딧 한도에 도달했어요."),
        CREDIT_WEEK(TOO_MANY_REQUESTS, "최근 7일의 AI 크레딧 한도에 도달했어요."),
        CREDIT_PAUSED(SERVICE_UNAVAILABLE, "공급사의 크레딧 또는 사용 한도로 AI 요청이 중단돼 있어요."),
        CREDIT_WINDOW_CLOSED(SERVICE_UNAVAILABLE, "확인된 무료 사용 기간이 끝났어요."),
        CREDIT_GRANT_LIMIT(TOO_MANY_REQUESTS, "이번 무료 사용 기간의 AI 요청 한도에 도달했어요."),
        CREDIT_GRANT_UNAVAILABLE(SERVICE_UNAVAILABLE, "무료 사용 한도를 확인할 수 없어요. 잠시 후 다시 확인해주세요.");

        private final HttpStatus status;
        private final String message;

        Reason(HttpStatus status, String message) {
            this.status = status;
            this.message = message;
        }
    }

    private final Reason reason;
    private final long retryAfterSeconds;

    LocalAiFailure(Reason reason) {
        this(reason, 0);
    }

    LocalAiFailure(Reason reason, long retryAfterSeconds) {
        this(reason, retryAfterSeconds, reason.message);
    }

    LocalAiFailure(Reason reason, long retryAfterSeconds, String message) {
        super(message + (retryAfterSeconds > 0 ? " " + waitText(retryAfterSeconds) + " 뒤에 다시 보낼 수 있어요." : ""), reason.status);
        this.reason = reason;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    Reason reason() { return reason; }
    long retryAfterSeconds() { return retryAfterSeconds; }
    private static String waitText(long seconds) {
        if (seconds < 60) return seconds + "초";
        if (seconds < 3600) return Math.ceilDiv(seconds, 60) + "분";
        return Math.ceilDiv(seconds, 3600) + "시간";
    }

    boolean stopsProvider() {
        return reason == Reason.PROVIDER_CREDITS || reason == Reason.PROVIDER_QUOTA;
    }
}
