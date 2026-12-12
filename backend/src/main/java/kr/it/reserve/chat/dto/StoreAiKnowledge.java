package kr.it.reserve.chat.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;

public record StoreAiKnowledge(String revision, List<ChatIntroResponse.Item> items,
                               @JsonInclude(JsonInclude.Include.NON_NULL) Boolean autoReplyEnabled) {
    public static final int MAX_ITEMS = 10;

    public static StoreAiKnowledge of(long storeId, List<ChatIntroResponse.Item> items) {
        var canonical = new StringBuilder().append(storeId).append(':');
        for (var item : items) {
            canonical.append(item.question().length()).append(':').append(item.question());
            canonical.append(item.answer().length()).append(':').append(item.answer());
        }
        try {
            var digest = MessageDigest.getInstance("SHA-256").digest(canonical.toString().getBytes(StandardCharsets.UTF_8));
            return new StoreAiKnowledge(HexFormat.of().formatHex(digest), List.copyOf(items), null);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required", impossible);
        }
    }

    public StoreAiKnowledge withAutoReply(boolean enabled) {
        return new StoreAiKnowledge(revision, items, enabled);
    }

    public record Preview(ChatIntroResponse.ReplySource reply, String question,
                          StoreAiKnowledge knowledge, List<ChatIntroResponse.ReplySource> candidates) {
        public static Preview immediate(ChatIntroResponse.ReplySource reply) {
            return new Preview(reply, null, null, List.of());
        }
    }
}
