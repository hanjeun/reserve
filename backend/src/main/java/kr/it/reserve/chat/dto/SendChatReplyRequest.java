package kr.it.reserve.chat.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import kr.it.reserve.chat.entity.SenderRole;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class SendChatReplyRequest extends SendMessageRequest {
    @NotNull
    @Positive
    private Long replyToMessageId;

    @NotNull
    private SenderRole viewerRole;
}
