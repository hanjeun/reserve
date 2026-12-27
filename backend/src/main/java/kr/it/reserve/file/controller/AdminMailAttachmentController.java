package kr.it.reserve.file.controller;

import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.global.common.ApiResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/admin/mail/{folder:received|sent}/{messageId}/attachments")
@PreAuthorize("hasRole('ADMIN')")
@RequiredArgsConstructor
public class AdminMailAttachmentController {
    private final SupportMailPhotos files;

    @GetMapping
    public ResponseEntity<ApiResponse<List<MailAttachmentInfo>>> list(@PathVariable String folder,
            @PathVariable Long messageId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(files.listAttachments("received".equals(folder), messageId),
                        "첨부 파일을 불러왔어요."));
    }

    @GetMapping("/{attachmentId}")
    public ResponseEntity<byte[]> download(@PathVariable String folder, @PathVariable Long messageId,
            @PathVariable Long attachmentId, @RequestParam(defaultValue = "false") boolean preview) {
        return files.attachment("received".equals(folder), messageId, attachmentId, preview);
    }
}
