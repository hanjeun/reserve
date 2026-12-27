package kr.it.reserve.global.error;

import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.accept.InvalidApiVersionException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.util.HashMap;
import java.util.Map;

@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {
    @ExceptionHandler(MaxUploadSizeExceededException.class)
    protected ResponseEntity<ApiResponse<Void>> handleUploadSize(MaxUploadSizeExceededException failure) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).cacheControl(CacheControl.noStore())
                .body(ApiResponse.error("첨부 용량이 허용 범위를 초과했어요."));
    }

    @ExceptionHandler(ResourceLimitException.class)
    protected ResponseEntity<ApiResponse<Void>> handleResourceLimit(ResourceLimitException failure) {
        return ResponseEntity.status(failure.getStatus())
                .header(HttpHeaders.RETRY_AFTER, String.valueOf(failure.retryAfterSeconds()))
                .cacheControl(CacheControl.noStore())
                .body(ApiResponse.error(failure.getMessage()));
    }

    @ExceptionHandler(kr.it.reserve.global.ratelimit.RedisAuthRateLimiter.Unavailable.class)
    protected ResponseEntity<ApiResponse<Void>> handleAuthenticationLimitUnavailable(
            kr.it.reserve.global.ratelimit.RedisAuthRateLimiter.Unavailable unavailable) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header("Retry-After", String.valueOf(unavailable.retrySeconds()))
                .header("Cache-Control", "no-store")
                .body(ApiResponse.error(unavailable.getMessage()));
    }

    /** 끊기거나 완료된 스트림에는 JSON 본문을 다시 쓰지 않는다. 실제 서버 예외는 아래 관문에 남긴다. */
    @ExceptionHandler(AsyncRequestNotUsableException.class)
    protected void handleClosedAsyncResponse(AsyncRequestNotUsableException ignored) {
        log.debug("Async response is no longer writable");
    }

    /** 요청 바인딩 오류는 서버 장애가 아니다. 거부한 원문 값·JSON을 로그나 응답에 복사하지 않는다. */
    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class,
            HttpMessageNotReadableException.class, BindException.class})
    protected ResponseEntity<ApiResponse<Void>> handleInvalidRequest(Exception e) {
        log.warn("Invalid request: errorType={}", e.getClass().getSimpleName());
        return ResponseEntity.badRequest().body(ApiResponse.error("입력 형식과 필수 항목을 확인해주세요."));
    }

    @ExceptionHandler(InvalidApiVersionException.class)
    protected ResponseEntity<ApiResponse<Void>> handleInvalidApiVersion(InvalidApiVersionException ignored) {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                .body(ApiResponse.error("지원하지 않는 API 버전이에요."));
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    protected ResponseEntity<ApiResponse<Void>> handleUnsupportedMethod(HttpRequestMethodNotSupportedException e) {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).headers(e.getHeaders())
                .body(ApiResponse.error("지원하지 않는 요청 방식이에요."));
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    protected ResponseEntity<ApiResponse<Void>> handleUnsupportedMediaType(HttpMediaTypeNotSupportedException e) {
        return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE).headers(e.getHeaders())
                .body(ApiResponse.error("지원하지 않는 요청 형식이에요."));
    }

    /**
     * 회원 정지/영구정지 로그인 차단
     * 구조화된 정지 정보(status/until/reason)를 ApiResponse.data로 포함하여 프론트엔드에 전달.
     * 이메일 로그인은 URL 리다이렉션이 아닌 일반 JSON 응답이므로
     * 메시지 인코딩/길이 제한 없이 사유 등 정보를 온전히 담을 수 있음.
     */
    @ExceptionHandler(MemberSuspendedException.class)
    protected ResponseEntity<ApiResponse<Map<String, String>>> handleMemberSuspended(MemberSuspendedException e) {
        log.warn("Login blocked (suspended): status={}, until={}", e.getSuspendStatus(), e.getSuspendedUntil());

        Map<String, String> data = new HashMap<>();
        data.put("status", e.getSuspendStatus());
        if (e.getSuspendedUntil() != null) data.put("until", e.getSuspendedUntil());
        if (e.getReason() != null) data.put("reason", e.getReason());

        return ResponseEntity
                .status(e.getStatus())
                .body(ApiResponse.<Map<String, String>>builder()
                        .success(false)
                        .message(e.getMessage())
                        .data(data)
                        .build());
    }

    /**
     * 비즈니스 예외 통합 처리 (도메인별 Custom Exception들)
     */
    @ExceptionHandler(BusinessException.class)
    protected ResponseEntity<ApiResponse<?>> handleBusinessException(BusinessException e) {
        // 500대 에러는 ERROR, 400대는 WARN으로 로그 레벨 차등 적용
        if (e.getStatus().is5xxServerError()) {
            log.error("Server business error: type={}, status={}",
                    e.getClass().getSimpleName(), e.getStatus().value());
        } else {
            log.warn("Client business warning: type={}, status={}",
                    e.getClass().getSimpleName(), e.getStatus().value());
        }

        var data = e instanceof ReservationException reservation && reservation.getCode() != null
                ? Map.of("code", reservation.getCode()) : null;
        return ResponseEntity
                .status(e.getStatus())
                .body(ApiResponse.error(e.getMessage(), data));
    }

    /**
     * Spring Security 권한 부족 예외 (403 Forbidden)
     * 직접 throw 하기보다 Custom Exception 사용을 권장하지만, 시큐리티 기본 흐름 대응용으로 유지
     */
    @ExceptionHandler(org.springframework.security.access.AccessDeniedException.class)
    protected ResponseEntity<ApiResponse<Void>> handleAccessDenied(org.springframework.security.access.AccessDeniedException e) {
        log.warn("Access denied");
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(ApiResponse.error("해당 리소스에 대한 접근 권한이 없어요."));
    }

    /** 미존재 경로는 404와 오류 종류만 기록해 경로 오타를 서버 장애로 처리하지 않는다. */
    @ExceptionHandler({NoResourceFoundException.class, NoHandlerFoundException.class})
    protected ResponseEntity<ApiResponse<Void>> handleNotFound(Exception e) {
        log.warn("No handler found: errorType={}", e.getClass().getSimpleName());
        return ResponseEntity
                .status(HttpStatus.NOT_FOUND)
                .body(ApiResponse.error("요청하신 경로를 찾을 수 없어요."));
    }

    /**
     * 예상치 못한 최상위 예외 처리 (500 Internal Server Error)
     */
    @ExceptionHandler(Exception.class)
    protected ResponseEntity<ApiResponse<Void>> handleException(Exception e) {
        // Throwable 메시지에는 SQL·외부 응답·개인정보가 섞일 수 있다. 코드 위치만 진단용으로 남긴다.
        String location = e.getStackTrace().length == 0 ? "unknown" : e.getStackTrace()[0].toString();
        log.error("Unhandled exception occurred: errorType={}, location={}", e.getClass().getSimpleName(), location);
        return ResponseEntity
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(ApiResponse.error("서버 내부 오류가 발생했어요. 잠시 후 다시 시도해주세요."));
    }
}
