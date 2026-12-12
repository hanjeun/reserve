package kr.it.reserve.chat.dto;

import kr.it.reserve.chat.entity.ChatRoom;
import kr.it.reserve.chat.entity.SenderRole;
import kr.it.reserve.member.dto.MemberBadges;
import lombok.Builder;
import lombok.Getter;

import java.util.List;

/** 대화 헤더와 최근 메시지를 함께 내려주는 공통 응답. */
@Getter
@Builder(toBuilder = true)
public class ConversationThreadResponse {

    private static final String MEMBER_VIEWER_ROLE = "MEMBER";
    private Long roomId;
    private String type;
    private Long storeId;
    private String storePublicId;
    private String storeImageUrl;
    private String title;
    private String counterpartName;
    private String counterpartPublicProfileId;
    private MemberBadges counterpartBadges;
    private boolean verifiedBusiness;
    private String counterpartProfileImage;
    private String viewerRole;
    private boolean canSend;
    private boolean messageRepliesEnabled;
    private boolean blocked;
    private boolean blockedByMe;
    private String sendDisabledReason;
    private boolean hasOlderMessages;
    private Long nextBeforeId;
    private List<ChatMessageResponse> messages;

    public static ConversationThreadResponse from(
            ChatRoom room, String title, String viewerRole, boolean canSend,
            ChatHistoryResponse history) {
        return from(room, title, viewerRole, canSend, history, null);
    }

    public static ConversationThreadResponse from(
            ChatRoom room, String title, String viewerRole, boolean canSend,
            ChatHistoryResponse history, String storeImageUrl) {
        return from(room, title, viewerRole, canSend, history, storeImageUrl, false);
    }

    public static ConversationThreadResponse from(
            ChatRoom room, String title, String viewerRole, boolean canSend,
            ChatHistoryResponse history, String storeImageUrl, boolean verifiedBusiness) {
        boolean blocked = room.isBlocked();
        boolean blockedByMe = room.isBlockedBy(SenderRole.valueOf(viewerRole));
        boolean support = room.getType() == ChatRoom.RoomType.SUPPORT;
        return ConversationThreadResponse.builder()
                .roomId(room.getId())
                .type(room.getType().name())
                .storeId(room.getStoreId())
                .storeImageUrl(support ? null : storeImageUrl)
                .verifiedBusiness(!support && verifiedBusiness)
                .title(support && MEMBER_VIEWER_ROLE.equals(viewerRole)
                        ? ConversationSummaryResponse.SUPPORT_NAME : title)
                .counterpartName(support && MEMBER_VIEWER_ROLE.equals(viewerRole)
                        ? ConversationSummaryResponse.SUPPORT_NAME : title)
                // 회원 화면에는 고객지원 담당자의 개인 정보를 노출하지 않는다. 관리자·사장님
                // 화면에서 상대인 회원의 공개 프로필 사진만 전달한다.
                .counterpartProfileImage(MEMBER_VIEWER_ROLE.equals(viewerRole)
                        ? null : room.getMember().getProfileImage())
                .counterpartBadges(MEMBER_VIEWER_ROLE.equals(viewerRole)
                        ? support ? ConversationSummaryResponse.SUPPORT_BADGES : null : MemberBadges.visibleFor(room.getMember()))
                .viewerRole(viewerRole)
                .canSend(canSend && !blocked)
                .messageRepliesEnabled(true)
                .blocked(blocked)
                .blockedByMe(blockedByMe)
                .sendDisabledReason(disabledReason(canSend, blocked, blockedByMe))
                .hasOlderMessages(history.isHasMore())
                .nextBeforeId(history.getNextBeforeId())
                .messages(history.getMessages())
                .build();
    }

    private static String disabledReason(boolean resourceAvailable, boolean blocked, boolean blockedByMe) {
        if (blocked) return blockedByMe ? "BLOCKED_BY_ME" : "BLOCKED_BY_OTHER";
        return resourceAvailable ? null : "STORE_UNAVAILABLE";
    }
}
