package kr.it.reserve.chat.dto;

public record ReplyDraftResponse(String answer, String sourceTitle, String sourceUrl, Long messageId) {
    public static ReplyDraftResponse needsReview(Long messageId) {
        return new ReplyDraftResponse(null, null, null, messageId);
    }
}
