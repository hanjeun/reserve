package kr.it.reserve.inquiry.service;

import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;

import java.util.UUID;

@Service
@ConditionalOnProperty(name = "mail.resend-inbound.enabled", havingValue = "true")
@RequiredArgsConstructor
public class OriginalMailAttachments {
    private final ResendInboundService inbound;
    private final ResendReceivedMailClient client;
    private final SupportMailPhotos files;
    private final InquiryRepository inquiries;

    @PreAuthorize("hasRole('ADMIN')")
    public MailAttachment read(long inquiryId, UUID attachmentId) {
        var original = inbound.original(inquiryId);
        var saved = files.listAttachments(true, inquiryId);
        var info = ResendReceivedMailClient.unstoredAttachments(original.path("attachments"), saved).stream()
                .filter(file -> file.id().equals(attachmentId))
                .findFirst().orElseThrow(ResendInboundService::originalUnavailable);
        var attachment = client.retrieveAttachment(UUID.fromString(original.path("id").asText()), info)
                .orElseThrow(ResendInboundService::originalUnavailable);
        if (!inquiries.existsByIdAndDeletedAtIsNull(inquiryId)) throw ResendInboundService.originalUnavailable();
        return attachment;
    }
}
