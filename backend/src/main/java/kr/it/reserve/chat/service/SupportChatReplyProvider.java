package kr.it.reserve.chat.service;

import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ReplyDraftResponse;

import java.util.List;

@FunctionalInterface
public interface SupportChatReplyProvider {
    ReplyDraftResponse fromChat(List<ChatMessageResponse> messages);
}
