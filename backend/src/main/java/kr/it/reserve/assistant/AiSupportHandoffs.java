package kr.it.reserve.assistant;

import kr.it.reserve.chat.dto.ReplyDraftResponse.Topic;

import java.util.UUID;

public interface AiSupportHandoffs {
    Long handOffFromAi(Long memberId, UUID requestId, Topic topic, String question, boolean refund);
}
