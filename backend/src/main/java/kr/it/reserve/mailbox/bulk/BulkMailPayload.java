package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.annotation.JsonInclude;
import kr.it.reserve.file.service.MailAttachment;

import java.util.List;
import java.util.Set;

// 재시도가 릴리스 경계를 넘어도 같은 발신자·본문·첨부를 사용해요.
record BulkMailPayload(String from, String subject, String body, String html,
                       boolean marketing, List<MailAttachment> attachments,
                       @JsonInclude(JsonInclude.Include.NON_EMPTY) Set<String> consentProofs) {
    BulkMailPayload(String from, String subject, String body, String html,
                    boolean marketing, List<MailAttachment> attachments) {
        this(from, subject, body, html, marketing, attachments, Set.of());
    }

    BulkMailPayload withConsentProofs(Set<String> proofs) {
        return new BulkMailPayload(from, subject, body, html, marketing, attachments, Set.copyOf(proofs));
    }

    @Override
    public String toString() {
        return "BulkMailPayload[redacted]";
    }
}
