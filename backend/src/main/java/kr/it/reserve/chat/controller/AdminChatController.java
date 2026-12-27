package kr.it.reserve.chat.controller;

import kr.it.reserve.chat.dto.ReplyDraftResponse;

import jakarta.validation.Valid;
import kr.it.reserve.chat.service.SupportChatReplyProvider;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ChatRoomResponse;
import kr.it.reserve.chat.dto.SendMessageRequest;
import kr.it.reserve.chat.dto.ChatReportResponse;
import kr.it.reserve.chat.dto.ChatReportContextResponse;
import kr.it.reserve.chat.dto.ReviewChatReportRequest;
import kr.it.reserve.chat.entity.ChatReport;
import kr.it.reserve.chat.service.ChatModerationService;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.chat.service.ChatImageService;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** 관리자용 채팅 API. */
@RestController
@RequestMapping("/api/admin/chat")
@RequiredArgsConstructor
public class AdminChatController {

    private static final String LOGIN_REQUIRED_MESSAGE = "로그인이 필요해요.";
    private static final String QUERY_SUCCESS_MESSAGE = "조회 성공";

    private final ChatService chatService;
    private final ChatModerationService moderationService;
    private final ChatImageService imageService;
    private final RateLimiter rateLimiter;
    private final SupportChatReplyProvider replyDrafts;

    /** 방 목록 — 안 읽은 방이 먼저, 그다음 최근 순. */
    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/rooms")
    public ResponseEntity<ApiResponse<Page<ChatRoomResponse>>> rooms(
            @RequestParam(defaultValue = "0") int page) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(chatService.listRoomsForAdmin(page, admin.getId()), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/rooms/{roomId}")
    public ResponseEntity<ApiResponse<List<ChatMessageResponse>>> messages(@PathVariable Long roomId) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(chatService.getRoomAsAdmin(roomId, admin.getId()), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/rooms/{roomId}/reply-draft")
    public ResponseEntity<ApiResponse<ReplyDraftResponse>> replyDraft(@PathVariable Long roomId) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        var draft = replyDrafts.fromChat(chatService.getRoomAsAdmin(roomId, admin.getId()));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(draft, QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/rooms/{roomId}/open")
    public ResponseEntity<ApiResponse<List<ChatMessageResponse>>> openRoom(@PathVariable Long roomId) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(chatService.readRoomAsAdmin(roomId, admin.getId()), QUERY_SUCCESS_MESSAGE));
    }

    /** 증분 폴링 — 관리자가 방을 열어둔 동안. */
    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/rooms/{roomId}/messages")
    public ResponseEntity<ApiResponse<List<ChatMessageResponse>>> poll(
            @PathVariable Long roomId,
            @RequestParam(required = false) Long afterId) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(chatService.getNewMessagesAsAdmin(roomId, afterId, admin.getId()), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/rooms/{roomId}/read")
    public ResponseEntity<ApiResponse<Boolean>> markRead(
            @PathVariable Long roomId,
            @RequestParam(required = false) Long readThroughId) {
        chatService.markRoomReadAsAdmin(roomId, readThroughId);
        return ResponseEntity.ok(ApiResponse.success(true, "읽음 처리 완료"));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/rooms/{roomId}/messages")
    public ResponseEntity<ApiResponse<ChatMessageResponse>> reply(
            @PathVariable Long roomId,
            @Valid @RequestBody SendMessageRequest request) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        if (!rateLimiter.tryConsume(admin.getId().toString(), RateLimiter.Policy.CHAT_MEMBER_SEND)) {
            throw new BusinessException("메시지를 너무 빠르게 보내고 있어요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
        return ResponseEntity.ok(ApiResponse.success(
                chatService.sendAsAdmin(
                        admin, roomId, request.getContent(), request.getClientMessageId()), "전송 완료"));
    }

    /** 탭 배지 — 답을 기다리는 방 개수. */
    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/waiting-count")
    public ResponseEntity<ApiResponse<Long>> waitingCount() {
        return ResponseEntity.ok(ApiResponse.success(chatService.adminWaitingRoomCount(), QUERY_SUCCESS_MESSAGE));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/reports")
    public ResponseEntity<ApiResponse<Page<ChatReportResponse>>> reports(
            @RequestParam(required = false) ChatReport.Status status,
            @RequestParam(defaultValue = "0") int page) {
        return ResponseEntity.ok(ApiResponse.success(
                moderationService.listReports(status, page), "채팅 신고 조회 성공"));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/reports/{reportId}/context")
    public ResponseEntity<ApiResponse<ChatReportContextResponse>> reportContext(
            @PathVariable Long reportId) {
        return ResponseEntity.ok(ApiResponse.success(
                moderationService.reportContext(SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), reportId), "채팅 신고 문맥 조회 성공"));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @PatchMapping("/reports/{reportId}")
    public ResponseEntity<ApiResponse<ChatReportResponse>> reviewReport(
            @PathVariable Long reportId,
            @Valid @RequestBody ReviewChatReportRequest request) {
        Member admin = SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE);
        return ResponseEntity.ok(ApiResponse.success(
                moderationService.reviewReport(admin, reportId, request), "채팅 신고 처리 완료"));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/reports/{reportId}/images/{messageId}")
    public ResponseEntity<byte[]> reportImage(@PathVariable Long reportId, @PathVariable Long messageId) {
        return ChatImageController.imageResponse(imageService.readForReport(
                SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), reportId, messageId));
    }

    @PreAuthorize("hasRole('ADMIN')")
    @GetMapping("/reports/{reportId}/files/{messageId}")
    public ResponseEntity<byte[]> reportDocument(@PathVariable Long reportId, @PathVariable Long messageId) {
        return ChatImageController.documentResponse(imageService.readDocumentForReport(
                SecurityUtil.getCurrentMember(LOGIN_REQUIRED_MESSAGE), reportId, messageId));
    }
}
