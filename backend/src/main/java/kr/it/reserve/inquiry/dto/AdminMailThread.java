package kr.it.reserve.inquiry.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.mailbox.dto.MailTime;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

public record AdminMailThread(List<Message> messages, boolean hasMore,
                              @JsonInclude(JsonInclude.Include.NON_NULL) Long olderCursor,
                              @JsonInclude(JsonInclude.Include.NON_NULL) Long newerCursor) {
    public AdminMailThread(List<Message> messages, boolean hasMore) {
        this(messages, hasMore, null, null);
    }

    public record Message(Long id, boolean received, String subject, String email, LocalDateTime at,
                          String text, String html, String status, String replySubject, boolean inboundEmail,
                          boolean originalAvailable, List<MailAttachmentInfo> attachments,
                          String messageId, String referencesHeader, boolean reconstructedHtml, boolean rawAvailable) {
        public String getMailInstant() {
            return MailTime.instant(at);
        }
    }

    public record Original(String html, List<OriginalMailAttachmentInfo> attachments, Map<Long, String> storedContentIds) {}

    public record Raw(String raw) {}
}
