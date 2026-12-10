package kr.it.reserve.chat.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

public record ReplyDraftResponse(String answer, String sourceTitle, String sourceUrl, Long messageId,
                                 @JsonInclude(JsonInclude.Include.NON_NULL) NextStep nextStep) {
    public ReplyDraftResponse(String answer, String sourceTitle, String sourceUrl, Long messageId) {
        this(answer, sourceTitle, sourceUrl, messageId, null);
    }

    public static ReplyDraftResponse needsReview(Long messageId) {
        return new ReplyDraftResponse(null, null, null, messageId);
    }

    public record NextStep(Topic topic, Action action) {}

    public enum Topic { ADVERTISING, REGISTRATION, RESERVATION, REPORT, ACCOUNT, BILLING, GENERAL }

    public enum Action { STAFF_REVIEW, OWN_LOOKUP, CLARIFY, DECLINE_LOOKUP }
}
