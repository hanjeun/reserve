package kr.it.reserve.inquiry.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.mailbox.dto.MailPreview;
import kr.it.reserve.mailbox.dto.MailTime;

import java.time.LocalDateTime;

public record InquirySummary(Long id, Inquiry.InquiryCategory category, String title, String contentPreview,
                             Inquiry.InquiryStatus status, boolean inboundEmail, boolean aiHandoff,
                             Long memberId, String memberName, String memberEmail,
                             @JsonFormat(pattern = "yyyy-MM-dd HH:mm") LocalDateTime createdAt,
                             @JsonFormat(pattern = "yyyy-MM-dd HH:mm") LocalDateTime answeredAt) {
    public InquirySummary {
        contentPreview = MailPreview.of(contentPreview);
        if (memberId == null && !inboundEmail) memberName += " (비회원)";
    }

    public String getCategoryDisplayName() {
        return category.getDisplayName();
    }

    public String getMailInstant() {
        return MailTime.instant(createdAt);
    }

    public String getStatusDisplayName() {
        return status.getDisplayName();
    }

    public String getReplySubject() {
        return Inquiry.replySubject(title, inboundEmail);
    }
}
