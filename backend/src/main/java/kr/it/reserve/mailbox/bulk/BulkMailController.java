package kr.it.reserve.mailbox.bulk;

import jakarta.validation.Valid;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.UploadRateLimit;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/admin/mail/bulk")
@PreAuthorize("hasRole('ADMIN')")
@ConditionalOnProperty(name = "reserve.mail.bulk.enabled", havingValue = "true")
@RequiredArgsConstructor
public class BulkMailController {
    private final BulkMailService batches;

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ApiResponse<BulkMailReceipt>> submit(@AuthenticationPrincipal Member admin,
            @RequestHeader("Idempotency-Key") UUID request, @Valid @RequestBody BulkMailRequest body) {
        return accepted(batches.submit(admin.getId(), request, body, List.of()));
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @UploadRateLimit(parts = "photos")
    public ResponseEntity<ApiResponse<BulkMailReceipt>> upload(@AuthenticationPrincipal Member admin,
            @RequestHeader("Idempotency-Key") UUID request, @Valid @RequestPart("request") BulkMailRequest body,
            @RequestPart(value = "photos", required = false) List<MultipartFile> photos) {
        return accepted(batches.submit(admin.getId(), request, body, photos));
    }

    @GetMapping("/{batchId}")
    public ResponseEntity<ApiResponse<BulkMailReceipt>> status(@AuthenticationPrincipal Member admin,
            @PathVariable UUID batchId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(batches.status(admin.getId(), batchId), "발송 상태를 확인했어요."));
    }

    private ResponseEntity<ApiResponse<BulkMailReceipt>> accepted(BulkMailReceipt receipt) {
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(receipt, receipt.localOnly() ? "테스트 요청을 접수했어요." : "발송 요청을 접수했어요."));
    }
}
