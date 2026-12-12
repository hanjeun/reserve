package kr.it.reserve.notification.controller;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.ratelimit.UploadRateLimit;
import kr.it.reserve.notification.service.SystemAnnouncementService;
import kr.it.reserve.notification.service.SystemAnnouncementService.Audience;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@Validated
public class SystemAnnouncementController {
    private final SystemAnnouncementService announcements;
    private final RateLimiter limiter;

    @GetMapping("/api/admin/chat/announcements/audience")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ApiResponse<SystemAnnouncementService.Preview>> audience(@RequestParam Audience audience) {
        var member = SecurityUtil.getCurrentMember();
        limit("member:" + member.getId(), RateLimiter.Policy.ADMIN_ANNOUNCEMENT_PREVIEW);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(
                ApiResponse.success(announcements.preview(member, audience), "공지 발송 대상을 확인했어요."));
    }

    @PostMapping(value = "/api/admin/chat/announcements", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasRole('ADMIN')")
    @UploadRateLimit(value = ResourceRateLimiter.Upload.CHAT, parts = "photos")
    public ResponseEntity<ApiResponse<SystemAnnouncementService.Confirmation>> publish(@RequestParam Audience audience,
            @RequestParam @Positive long expectedRecipients, @RequestParam UUID requestId,
            @RequestParam(required = false) @Size(max = 2000) String content,
            @RequestPart(value = "photos", required = false) List<MultipartFile> photos) {
        var member = SecurityUtil.getCurrentMember();
        limit("member:" + member.getId(), RateLimiter.Policy.ADMIN_ANNOUNCEMENT_SEND);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                announcements.publish(member, audience, expectedRecipients, requestId, content, photos == null ? List.of() : photos),
                "RESERVE 알림으로 공지를 보냈어요."));
    }

    @GetMapping("/api/chat/notifications/announcements/{id}/photos/{position}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<byte[]> photo(@PathVariable @Positive long id, @PathVariable @Min(0) @Max(SystemAnnouncementService.MAX_PHOTOS - 1) int position) {
        return image(id, position, false);
    }

    @GetMapping("/api/chat/notifications/announcements/{id}/photos/{position}/thumbnail")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<byte[]> thumbnail(@PathVariable @Positive long id, @PathVariable @Min(0) @Max(SystemAnnouncementService.MAX_PHOTOS - 1) int position) {
        return image(id, position, true);
    }

    private ResponseEntity<byte[]> image(long id, int position, boolean thumbnail) {
        var member = SecurityUtil.getCurrentMember();
        limit("member:" + member.getId(), RateLimiter.Policy.CHAT_ATTACHMENT_READ);
        var result = announcements.readImage(member, id, position, thumbnail);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.parseMediaType(result.contentType())).body(result.bytes());
    }

    private void limit(String key, RateLimiter.Policy policy) {
        if (!limiter.tryConsume(key, policy)) throw ResourceLimitException.exceeded("전체 공지", policy.refillDuration().toMillis());
    }
}
