package kr.it.reserve.chat.controller;

import kr.it.reserve.chat.dto.ReplyDraftResponse;
import kr.it.reserve.chat.dto.StoreInquiryReplyState;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import kr.it.reserve.chat.service.StoreReplyMatcher;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ChatHistoryResponse;
import kr.it.reserve.chat.dto.SendMessageRequest;
import kr.it.reserve.chat.dto.SendChatReplyRequest;
import kr.it.reserve.chat.dto.ConversationSummaryResponse;
import kr.it.reserve.chat.dto.ConversationThreadResponse;
import kr.it.reserve.chat.dto.ChatReportResponse;
import kr.it.reserve.chat.dto.ConversationModerationStateResponse;
import kr.it.reserve.chat.dto.CreateChatReportRequest;
import kr.it.reserve.chat.entity.ChatRoom;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.chat.service.ChatModerationService;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.notification.service.ReservationNotificationService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import org.springframework.data.domain.Page;

/** 대화 유형과 요청 회원으로 접근 권한을 확인하는 채팅 API. */
@RestController
@RequestMapping("/api/chat")
@RequiredArgsConstructor
public class ChatApiController {

    private static final String LOGIN_REQUIRED_MESSAGE = "로그인이 필요해요.";
    private static final String QUERY_SUCCESS_MESSAGE = "조회 성공";
    private static final String SEND_SUCCESS_MESSAGE = "전송 완료";

    private final ChatService chatService;
    private final ChatModerationService moderationService;
    private final RateLimiter rateLimiter;
    private final ReservationNotificationService reservationNotifications;
    private final ChatIntroService introService;
    private final ObjectProvider<StoreReplyMatcher> semanticSearch;

    /** MessengerShell 목록. 빈 고객지원 방은 만들지 않고 실제 대화만 반환한다. */
    @PreAuthorize("isAuthenticated()")
    @GetMapping("/conversations")
    public ResponseEntity<ApiResponse<Page<ConversationSummaryResponse>>> conversations(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "false") boolean hidden) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.listMyConversations(me, page, hidden), "대화 목록 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/support")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> support() {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(chatService.getSupportConversation(me), "고객지원 대화 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/support/open")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> openSupport() {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.openSupportConversation(me), "고객지원 대화 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/support/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> sendSupport(
            @Valid @RequestBody SendMessageRequest request,
            HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.sendAsMember(me, request.getContent(), request.getClientMessageId()), SEND_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/rooms/{roomId}/replies")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> sendReply(@PathVariable Long roomId,
            @Valid @RequestBody SendChatReplyRequest request, HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok(ApiResponse.success(chatService.sendReply(me, roomId, request.getViewerRole(),
                request.getContent(), request.getClientMessageId(), request.getReplyToMessageId()), SEND_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/stores/{storeId}")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> storeConversation(
            @PathVariable Long storeId) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(chatService.getStoreConversation(me, storeId), "가게 대화 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/stores/{storeId}/open")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> openStoreConversation(@PathVariable Long storeId) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.openStoreConversation(me, storeId), "가게 대화 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/stores/{storeId}/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> sendStoreMessage(
            @PathVariable Long storeId,
            @Valid @RequestBody SendMessageRequest request,
            HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        var suggested = findLocalStoreReply(me, storeId, request.getContent());
        var saved = suggested == null ? chatService.sendAsMemberToStore(me, storeId, request.getContent(), request.getClientMessageId())
                : chatService.sendAsMemberToStore(me, storeId, request.getContent(), request.getClientMessageId(), suggested);
        return ResponseEntity.ok(ApiResponse.success(saved, SEND_SUCCESS_MESSAGE));
    }

    private ChatIntroService.AutomaticReply findLocalStoreReply(Member member, Long storeId, String question) {
        var search = semanticSearch.getIfAvailable();
        if (search == null || !search.onDevice()) return null;
        var snapshot = introService.prepareCustomerAutoReply(member, storeId, question);
        if (snapshot.candidates().isEmpty()) return null;
        try {
            var reply = search.find(member.getId(), storeId, snapshot.question(), snapshot.candidates());
            return new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), reply);
        } catch (ChatException | ResourceLimitException unavailable) {
            // 검색이 쉬는 동안에도 고객 질문은 보낸다.
            return new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), null);
        }
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/direct/profiles/{publicId}/open")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> openDirectConversation(
            @PathVariable String publicId, HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                chatService.openDirectConversation(me, publicId), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/direct/rooms/{roomId}/open")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> directConversation(@PathVariable Long roomId) {
        Member me = readMember();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                chatService.readDirectConversation(me, roomId), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/direct/rooms/{roomId}/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> sendDirectMessage(
            @PathVariable Long roomId, @Valid @RequestBody SendMessageRequest request, HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                chatService.sendDirect(me, roomId, request.getContent(), request.getClientMessageId()), SEND_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/store-inbox")
    public ResponseEntity<ApiResponse<Page<ConversationSummaryResponse>>> storeInbox(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "false") boolean hidden,
            @RequestParam(required = false) StoreInquiryReplyState replyState) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.listStoreInbox(me, page, hidden, replyState), "가게 받은 문의 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/store-inbox/{roomId}")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> openStoreInbox(
            @PathVariable Long roomId) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(chatService.getRoomAsOwner(me, roomId), "가게 문의 조회 성공"));
    }

    @PreAuthorize("hasRole('BUSINESS') and @memberPlanService.enabled()")
    @GetMapping("/store-inbox/{roomId}/reply-draft")
    public ResponseEntity<ApiResponse<ReplyDraftResponse>> storeReplyDraft(@PathVariable Long roomId) {
        Member owner = readMember();
        var message = chatService.getStoreReplyQuestion(owner, roomId);
        var source = message.question() == null ? null : introService.draftStoreReply(owner, message.storeId(), message.question());
        var draft = source == null ? new ReplyDraftResponse(null, null, null, message.messageId())
                : new ReplyDraftResponse(source.answer(), source.question(), source.sourceUrl(), message.messageId());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(draft, "답변 초안을 확인했어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/store-inbox/{roomId}/open")
    public ResponseEntity<ApiResponse<ConversationThreadResponse>> markStoreInboxOpened(@PathVariable Long roomId) {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.readRoomAsOwner(me, roomId), "가게 문의 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/store-inbox/{roomId}/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> replyStoreMessage(
            @PathVariable Long roomId,
            @Valid @RequestBody SendMessageRequest request,
            HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.sendAsOwner(
                        me, roomId, request.getContent(), request.getClientMessageId()), SEND_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/rooms/{roomId}/messages")
    public ResponseEntity<ApiResponse<List<ChatMessageResponse>>> pollConversation(
            @PathVariable Long roomId,
            @RequestParam(required = false) Long afterId) {
        Member me = readMember();
        chatService.assertParticipant(roomId, me);
        return ResponseEntity.ok(ApiResponse.success(
                chatService.getNewMessages(roomId, afterId, me.getId()), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/rooms/{roomId}/history")
    public ResponseEntity<ApiResponse<ChatHistoryResponse>> conversationHistory(
            @PathVariable Long roomId,
            @RequestParam Long beforeId,
            @RequestParam(defaultValue = "50") int size) {
        Member me = readMember();
        chatService.assertHistoryAccess(roomId, me);
        return ResponseEntity.ok(ApiResponse.success(
                chatService.getOlderMessages(roomId, beforeId, size, me.getId()), "이전 대화 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/rooms/{roomId}/read")
    public ResponseEntity<ApiResponse<Map<String, Boolean>>> markConversationRead(
            @PathVariable Long roomId,
            @RequestParam(defaultValue = "MEMBER") String viewerRole,
            @RequestParam(required = false) Long readThroughId) {
        Member me = readMember();
        chatService.markReadAsParticipant(roomId, me, viewerRole, readThroughId);
        return ResponseEntity.ok(ApiResponse.success(Map.of("read", true), "읽음 처리 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @PutMapping("/rooms/{roomId}/block")
    public ResponseEntity<ApiResponse<ConversationModerationStateResponse>> setConversationBlocked(
            @PathVariable Long roomId,
            @RequestParam String viewerRole,
            @RequestParam(defaultValue = "true") boolean blocked) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(
                moderationService.setBlocked(me, roomId, viewerRole, blocked),
                blocked ? "대화를 차단했어요." : "대화 차단을 해제했어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @PutMapping("/rooms/{roomId}/visibility")
    public ResponseEntity<ApiResponse<Void>> setVisibility(@PathVariable Long roomId,
            @RequestParam String viewerRole, @RequestParam boolean hidden) {
        moderationService.setHidden(SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), roomId, viewerRole, hidden);
        return ResponseEntity.ok(ApiResponse.success(null, hidden ? "내 목록에서 숨겼어요." : "대화를 복원했어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @DeleteMapping("/rooms/{roomId}/messages")
    public ResponseEntity<ApiResponse<Void>> clearConversationMessages(@PathVariable Long roomId, @RequestParam String viewerRole) {
        moderationService.clearMessages(SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), roomId, viewerRole);
        return ResponseEntity.ok(ApiResponse.success(null, "내 대화 내용을 삭제했어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @PutMapping("/rooms/{roomId}/leave")
    public ResponseEntity<ApiResponse<Void>> leaveConversation(@PathVariable Long roomId, @RequestParam String viewerRole) {
        moderationService.leave(SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), roomId, viewerRole);
        return ResponseEntity.ok(ApiResponse.success(null, "채팅방에서 나갔어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @PostMapping("/rooms/{roomId}/reports")
    public ResponseEntity<ApiResponse<ChatReportResponse>> reportConversation(
            @PathVariable Long roomId,
            @RequestParam String viewerRole,
            @Valid @RequestBody CreateChatReportRequest request) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!rateLimiter.tryConsume("member-" + me.getId(), RateLimiter.Policy.CHAT_REPORT)) {
            return ResponseEntity.status(429)
                    .body(ApiResponse.error("신고 요청이 너무 많아요. 잠시 후 다시 시도해주세요."));
        }
        return ResponseEntity.ok(ApiResponse.success(
                moderationService.createReport(me, roomId, viewerRole, request), "신고를 접수했어요."));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping(value = "/unread", params = "!split")
    public ResponseEntity<ApiResponse<Long>> totalUnread() {
        UnreadCounts unread = unreadCounts();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(unread.messages() + unread.notifications(), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping(value = "/unread", params = "split")
    public ResponseEntity<ApiResponse<UnreadCounts>> splitUnread() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(unreadCounts(), QUERY_SUCCESS_MESSAGE));
    }

    private UnreadCounts unreadCounts() {
        Member me = readMember();
        return new UnreadCounts(chatService.totalUnreadCount(me), reservationNotifications.unread(me));
    }

    public record UnreadCounts(long messages, long notifications) {}

    /** 내 대화 열기 — 방이 없으면 만들고, 최근 메시지를 주고, 안 읽음을 0으로. */
    @PreAuthorize("isAuthenticated()")
    @GetMapping("/my")
    public ResponseEntity<ApiResponse<Map<String, Object>>> openMy() {
        Member me = readMember();
        ChatRoom room = chatService.openMyRoom(me);
        List<ChatMessageResponse> messages = chatService.readMyMessages(me);
        return ResponseEntity.ok(ApiResponse.success(
                Map.of("roomId", room.getId(), "messages", messages), "대화 조회 성공"));
    }

    /**
     * 메시지 전송.
     *
     * <p>화면은 전송 중 버튼을 잠그지만 그건 <b>화면의 예의일 뿐</b>이다 —
     * API 를 직접 부르면 아무 제약이 없어서 계정 하나로 대화 테이블을 무한히 늘릴 수 있었다.
     * 한도 근거는 {@link RateLimiter.Policy#CHAT_SEND} 주석에 있다.
     */
    @PreAuthorize("isAuthenticated()")
    @PostMapping("/my/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> send(
            @Valid @RequestBody SendMessageRequest request,
            HttpServletRequest httpRequest) {
        Member me = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!canSend(me, httpRequest)) return tooManyRequests();
        return ResponseEntity.ok(ApiResponse.success(
                chatService.sendAsMember(me, request.getContent(), request.getClientMessageId()), SEND_SUCCESS_MESSAGE));
    }

    /**
     * 증분 폴링. 화면이 패널을 열고 있는 동안에만 부른다.
     * 방 소유 확인을 먼저 한다 — 이 경로만 방 ID 를 받기 때문이다.
     */
    @PreAuthorize("isAuthenticated()")
    @GetMapping("/my/messages")
    public ResponseEntity<ApiResponse<List<ChatMessageResponse>>> poll(
            @RequestParam Long roomId,
            @RequestParam(required = false) Long afterId) {
        Member me = readMember();
        chatService.assertOwnedBy(roomId, me);
        return ResponseEntity.ok(ApiResponse.success(
                chatService.getNewMessages(roomId, afterId, me.getId()), QUERY_SUCCESS_MESSAGE));
    }

    /** 배지용 — 패널이 닫혀 있을 때 훨씬 긴 주기로 부른다. */
    @PreAuthorize("isAuthenticated()")
    @GetMapping("/my/unread")
    public ResponseEntity<ApiResponse<Long>> unread() {
        Member me = readMember();
        return ResponseEntity.ok(ApiResponse.success(chatService.myUnreadCount(me), QUERY_SUCCESS_MESSAGE));
    }

    private Member readMember() {
        Member member = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        var policy = RateLimiter.Policy.CHAT_READ;
        if (!rateLimiter.tryConsume("member:" + member.getId(), policy)) {
            throw ResourceLimitException.exceeded("대화 조회", policy.refillDuration().toMillis());
        }
        return member;
    }

    private boolean canSend(Member member, HttpServletRequest request) {
        return rateLimiter.tryConsume(member.getId().toString(), RateLimiter.Policy.CHAT_MEMBER_SEND)
                && rateLimiter.tryConsume(IpExtractor.extract(request), RateLimiter.Policy.CHAT_SEND);
    }

    private <T> ResponseEntity<ApiResponse<T>> tooManyRequests() {
        return ResponseEntity.status(429)
                .body(ApiResponse.error("메시지를 너무 빠르게 보내고 있어요. 잠시 후 다시 시도해주세요."));
    }
}
