package kr.it.reserve.inquiry.controller;

import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.inquiry.service.OriginalMailAttachments;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@ConditionalOnProperty(name = "mail.resend-inbound.enabled", havingValue = "true")
@RequiredArgsConstructor
public class OriginalMailAttachmentController {
    private final OriginalMailAttachments originals;

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/api/admin/mail/received/{inquiryId}/original/attachments/{attachmentId}")
    public ResponseEntity<byte[]> download(@PathVariable long inquiryId, @PathVariable UUID attachmentId,
            @RequestParam(defaultValue = "false") boolean preview) {
        return SupportMailPhotos.attachmentResponse(originals.read(inquiryId, attachmentId), preview);
    }
}
