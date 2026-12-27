package kr.it.reserve.mailbox.dto;

import java.time.LocalDateTime;

public record AdminSentMailSummary(Long id, String toEmail, String subject, String bodyPreview, LocalDateTime sentAt) {
    public AdminSentMailSummary {
        bodyPreview = MailPreview.of(bodyPreview);
    }

    public String getMailInstant() {
        return MailTime.instant(sentAt);
    }
}
