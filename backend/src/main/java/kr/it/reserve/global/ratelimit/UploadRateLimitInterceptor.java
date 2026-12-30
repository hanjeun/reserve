package kr.it.reserve.global.ratelimit;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.global.security.MemberRequestScope;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.util.WebUtils;

import java.util.function.Supplier;

public final class UploadRateLimitInterceptor implements HandlerInterceptor {
    private static final String RELEASE = UploadRateLimitInterceptor.class.getName() + ".release";

    private final ResourceRateLimiter limits;

    private final Supplier<Long> currentMemberId;

    public UploadRateLimitInterceptor(ResourceRateLimiter limits, Supplier<Long> currentMemberId) {
        this.limits = limits;
        this.currentMemberId = currentMemberId;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod method) || request.getAttribute(RELEASE) != null) {
            return true;
        }
        var multipart = WebUtils.getNativeRequest(request, MultipartHttpServletRequest.class);
        if (multipart == null) return true;
        // 전송 헤더용 여유를 첨부에 쓸 수 없도록 미지정 필드도 합산한다.
        long remaining = ImageFileValidator.MAX_FILE_BYTES;
        for (var files : multipart.getMultiFileMap().values()) {
            for (MultipartFile file : files) {
                remaining -= file.getSize();
                if (remaining < 0) throw new MaxUploadSizeExceededException(ImageFileValidator.MAX_FILE_BYTES);
            }
        }

        UploadRateLimit rule = method.getMethodAnnotation(UploadRateLimit.class);
        if (rule == null || !limits.enabled()) return true;
        Long memberId = currentMemberId.get();
        if (memberId == null && !rule.allowGuests()) return true;
        if (rule.requireMemberScope()) MemberRequestScope.require(request, memberId);

        int count = 0;
        long bytes = 0;
        for (var entry : multipart.getMultiFileMap().entrySet()) {
            if (!isFilePart(rule, entry.getKey())) continue;
            for (MultipartFile file : entry.getValue()) {
                if (file.isEmpty()) continue;
                count++;
                bytes += file.getSize();
            }
        }
        if (count > 0) {
            Runnable release = memberId != null
                    ? limits.upload(memberId, rule.value(), count, bytes)
                    : limits.guestUpload(IpExtractor.extract(request), rule.value(), count, bytes);
            request.setAttribute(RELEASE, release);
        }
        return true;
    }

    private static boolean isFilePart(UploadRateLimit rule, String name) {
        // @ModelAttribute의 인덱스 첨부와 @RequestPart의 반복 첨부를 함께 세고 JSON DTO는 제외한다.
        int bracket = name.indexOf('[');
        String field = bracket < 0 ? name : name.substring(0, bracket);
        for (String part : rule.parts()) {
            if (part.equals(field)) return true;
        }
        return false;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception error) {
        if (request.getAttribute(RELEASE) instanceof Runnable release) {
            request.removeAttribute(RELEASE);
            release.run();
        }
    }
}
