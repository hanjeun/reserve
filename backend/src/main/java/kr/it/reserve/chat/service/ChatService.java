package kr.it.reserve.chat.service;

import kr.it.reserve.member.dto.MemberBadges;

import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ChatAttachmentPayload;
import kr.it.reserve.file.util.ChatDocumentValidator;
import kr.it.reserve.chat.dto.ChatHistoryResponse;
import kr.it.reserve.chat.dto.ChatRoomResponse;
import kr.it.reserve.chat.dto.ConversationSummaryResponse;
import kr.it.reserve.chat.dto.ConversationThreadResponse;
import kr.it.reserve.chat.dto.StoreInquiryReplyState;
import kr.it.reserve.chat.entity.ChatMessage;
import kr.it.reserve.chat.entity.ChatRoom;
import kr.it.reserve.chat.entity.SenderRole;
import kr.it.reserve.chat.repository.ChatMessageRepository;
import kr.it.reserve.chat.repository.ChatMessageHiddenRepository;
import kr.it.reserve.chat.repository.ChatRoomRepository;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.review.dto.PublicReviewAuthor;
import kr.it.reserve.review.service.ReviewAuthorReader;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import kr.it.reserve.file.service.UploadTransactions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Stream;

/** 고객지원·가게 문의·개인 대화의 접근 권한을 분리한다. */
@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ChatService {
    private static final String MEMBER_VIEWER_ROLE = "MEMBER";
    private static final String OWNER_VIEWER_ROLE = "OWNER";

    /** 한 번에 내려줄 메시지 수. 채팅은 끝에서 시작하므로 이 정도면 첫 화면이 다 찬다. */
    private static final int PAGE_SIZE = 50;

    /** 관리자 목록 한 페이지. */
    private static final int ROOM_PAGE_SIZE = 20;

    private final ChatRoomRepository roomRepository;
    private final ChatMessageRepository messageRepository;
    private final MemberRepository memberRepository;
    private final StoreRepository storeRepository;
    private final ChatMessageHiddenRepository hiddenRepository;
    private final ReviewAuthorReader profileAuthors;
    private final FeedService profiles;
    private final ChatIntroService intro;
    private final UploadTransactions uploads;

    // 손님

    /**
     * 내 문의방을 연다. <b>없으면 만든다.</b>
     *
     * <p>"방 만들기" 버튼을 따로 두지 않는 이유 — 손님 입장에서 방은 개념이 아니라
     * 그냥 "문의하기"다. 버튼을 나누면 빈 방이 쌓이고, 손님은 왜 두 단계인지 모른다.
     */
    @Transactional
    public ChatRoom openMyRoom(Member member) {
        return findOrCreateSupportRoom(member);
    }

    private ChatRoom findOrCreateSupportRoom(Member member) {
        // 회원 행을 먼저 잠그면 같은 회원의 첫 두 요청이 동시에 빈 방을 보고 중복 생성하지 못한다.
        Member activeMember = memberRepository.findActiveByIdForUpdate(member.getId())
                .orElseThrow(() -> new ChatException("회원을 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        return roomRepository.findByMemberIdAndTypeForUpdate(
                        activeMember.getId(), ChatRoom.RoomType.SUPPORT)
                .orElseGet(() -> roomRepository.save(ChatRoom.builder()
                        .member(activeMember)
                        .type(ChatRoom.RoomType.SUPPORT)
                        .build()));
    }

    /**
     * 내 방의 메시지를 읽는다. <b>읽는 순간 안 읽은 수가 0이 된다.</b>
     *
     * <p>별도의 "읽음 처리" API 를 두지 않는 이유 — 두면 화면이 그걸 부르는 걸 잊는 순간
     * 배지가 영영 안 사라진다. 읽기와 읽음 처리를 한 호출에 묶으면 빠뜨릴 수가 없다.
     */
    @Transactional
    public List<ChatMessageResponse> readMyMessages(Member member) {
        ChatRoom room = findOrCreateSupportRoom(member);
        room.markRead(SenderRole.MEMBER);
        return recentWindow(room.getId(), member.getId()).getMessages();
    }

    @Transactional
    public ChatMessageResponse sendAsMember(Member member, String content) {
        return append(findOrCreateSupportRoom(member), SenderRole.MEMBER, member.getId(), content, null);
    }

    @Transactional
    public ChatMessageResponse sendAsMember(Member member, String content, String clientMessageId) {
        ChatRoom room = findOrCreateSupportRoom(member);
        return append(room, SenderRole.MEMBER, member.getId(), content, clientMessageId);
    }

    public long myUnreadCount(Member member) {
        return roomRepository.sumMemberUnread(member.getId());
    }

    @Transactional(propagation = Propagation.NEVER)
    public ChatMessageResponse sendAttachment(Member member, Long roomId, String content, String clientMessageId,
                                               Supplier<ChatAttachmentPayload> upload) {
        return sendAttachment(member, roomId, content, clientMessageId, null, upload);
    }

    @Transactional(propagation = Propagation.NEVER)
    public ChatMessageResponse sendAttachment(Member member, Long roomId, String content, String clientMessageId,
                                               Long replyToMessageId, Supplier<ChatAttachmentPayload> upload) {
        var existing = uploads.inspect(() -> attachment(findRoom(roomId), member, content, clientMessageId, replyToMessageId, null));
        if (existing != null) return existing;
        var staged = java.util.Objects.requireNonNull(upload.get());
        // 업로드 중 차단, 권한 변경, 같은 메시지의 선행 커밋이 가능해요.
        return uploads.write(() -> attachment(findRoomForUpdate(roomId), member, content, clientMessageId, replyToMessageId, staged));
    }

    private ChatMessageResponse attachment(ChatRoom room, Member authenticated, String content, String clientMessageId,
                                            Long replyToMessageId, ChatAttachmentPayload attachment) {
        Long roomId = room.getId();
        Member member = memberRepository.findByIdAndDeletedAtIsNull(authenticated.getId())
                .filter(current -> !current.isSuspended() && !current.isAccountProtected()
                        && current.getAuthVersion() == authenticated.getAuthVersion()
                        && current.getRole() == authenticated.getRole())
                .orElseThrow(() -> new ChatException("다시 로그인해주세요.", HttpStatus.UNAUTHORIZED));
        if (room.getType() == ChatRoom.RoomType.DIRECT) {
            requireDirectParticipant(room, member);
            throw new ChatException("개인 대화에서는 문자 메시지를 보낼 수 있어요.");
        }
        SenderRole sender;
        if (room.getMember().getId().equals(member.getId())) {
            sender = SenderRole.MEMBER;
            if (room.getType() == ChatRoom.RoomType.STORE) findMessageableStore(room.getStoreId());
        } else if (room.getType() == ChatRoom.RoomType.SUPPORT && member.getRole() == Role.ADMIN) {
            sender = SenderRole.ADMIN;
        } else {
            assertStoreOwner(room, member);
            findMessageableStore(room.getStoreId());
            sender = SenderRole.OWNER;
        }
        assertNotBlocked(room);
        var existing = messageRepository.findByRoomIdAndSenderMemberIdAndClientMessageId(
                roomId, member.getId(), clientMessageId);
        if (existing.isPresent()) return messageResponses(List.of(existing.get()), member.getId()).getFirst();
        validateReplyTarget(room, member.getId(), replyToMessageId);
        if (attachment == null) return null;
        uploads.attach(attachment.key());
        String caption = content == null ? "" : content.trim();
        ChatMessage saved = messageRepository.save(ChatMessage.builder().room(room).senderRole(sender)
                .senderMemberId(member.getId()).clientMessageId(clientMessageId).content(caption)
                .replyToMessageId(replyToMessageId)
                .imageKey(attachment.key()).imageContentType(attachment.contentType())
                .imageOriginalFilename(ChatAttachmentFilename.sanitize(attachment.originalFilename(), attachment.contentType()))
                .imageWidth(attachment.width()).imageHeight(attachment.height()).imageBytes(attachment.bytes()).build());
        String label = ChatDocumentValidator.supports(attachment.contentType()) ? "파일" : "사진";
        room.onMessageSent(sender, LocalDateTime.now(Clock.systemDefaultZone()), caption.isEmpty() ? label : label + " · " + caption);
        return messageResponses(List.of(saved), member.getId()).getFirst();
    }

    /** 관리자는 고객지원 첨부만 직접 조회한다. 가게 대화는 참가자 권한을 검사한다. */
    public void assertImageReader(Long roomId, Member member) {
        ChatRoom room = findRoom(roomId);
        if (room.getType() == ChatRoom.RoomType.SUPPORT && member.getRole() == Role.ADMIN) return;
        assertParticipant(roomId, member);
    }

    /** 내가 참여한 대화를 하나의 메신저 목록으로 반환한다. */
    public Page<ConversationSummaryResponse> listMyConversations(Member member, int page) {
        return listMyConversations(member, page, false);
    }

    public Page<ConversationSummaryResponse> listMyConversations(Member member, int page, boolean hidden) {
        var pageable = PageRequest.of(Math.max(page, 0), ROOM_PAGE_SIZE);
        Page<ChatRoom> rooms = hidden ? roomRepository.findHiddenForMember(member.getId(), pageable)
                : roomRepository.findForMember(member.getId(), pageable);
        Map<Long, String> previews = missingPreviewFallbacks(rooms.getContent());
        Map<Long, Store> stores = storesForRooms(rooms.getContent());
        Map<Long, String> personalPreviews = personalPreviewOverrides(rooms.getContent(), member.getId());
        List<Long> directPeers = rooms.getContent().stream().filter(room -> room.getType() == ChatRoom.RoomType.DIRECT)
                .map(room -> directCounterpart(room, room.directRole(member.getId())).getId()).distinct().toList();
        var directProfiles = directPeers.isEmpty() ? Map.<Long, PublicReviewAuthor>of()
                : profileAuthors.reviewAuthors(directPeers, member);
        return rooms.map(room -> {
            if (room.getType() == ChatRoom.RoomType.DIRECT) {
                SenderRole role = room.directRole(member.getId());
                var profile = directProfiles.get(directCounterpart(room, role).getId());
                return withPersonalPreview(ConversationSummaryResponse.forDirect(room, role, previews.get(room.getId()),
                        directName(profile), profile == null ? null : profile.avatarUrl(),
                        profile == null ? null : profile.badges()), personalPreviews);
            }
            Store store = room.getStoreId() == null ? null : stores.get(room.getStoreId());
            var summary = ConversationSummaryResponse.forMember(room, previews.get(room.getId()), storeImage(store), verifiedStore(store));
            var storeBadge = administratorStoreBadge(store);
            if (storeBadge != null) summary = summary.toBuilder().counterpartBadges(storeBadge).build();
            return withPersonalPreview(summary, personalPreviews);
        });
    }

    @Transactional
    public ConversationThreadResponse openDirectConversation(Member viewer, String publicProfileId) {
        Long target = profiles.directRecipientId(publicProfileId);
        Long requester = viewer.getId();
        if (target.equals(requester)) throw new ChatException("내 프로필에는 메시지를 보낼 수 없어요.");

        // 요청 방향이 달라도 같은 두 회원을 순서대로 잠가 방을 한 번만 만든다.
        Member first = lockDirectMember(Math.min(requester, target));
        Member second = lockDirectMember(Math.max(requester, target));
        var existing = roomRepository.findDirectPairForUpdate(first.getId(), second.getId());
        profiles.requireDirectMessagePermission(target, requester);
        ChatRoom room = existing.orElseGet(() -> roomRepository.save(ChatRoom.builder()
                .member(first).directPeer(second).type(ChatRoom.RoomType.DIRECT).build()));
        return directThread(room, viewer, recentWindow(room.getId(), requester));
    }

    @Transactional
    public ConversationThreadResponse readDirectConversation(Member viewer, Long roomId) {
        ChatRoom room = findRoomForUpdate(roomId);
        SenderRole role = requireDirectParticipant(room, viewer);
        room.markRead(role);
        return directThread(room, viewer, recentWindow(roomId, viewer.getId()));
    }

    @Transactional
    public ChatMessageResponse sendDirect(Member viewer, Long roomId, String content, String clientMessageId) {
        ChatRoom room = findRoomForUpdate(roomId);
        return append(room, directWriter(room, viewer), viewer.getId(), content, clientMessageId);
    }

    @Transactional
    public ChatMessageResponse sendReply(Member member, Long roomId, SenderRole requestedRole, String content,
                                         String clientMessageId, Long replyToMessageId) {
        ChatRoom room = findRoomForUpdate(roomId);
        if (room.getType() == ChatRoom.RoomType.DIRECT) {
            if (directWriter(room, member) != requestedRole) throw replyForbidden();
        } else {
            switch (requestedRole) {
                case MEMBER -> {
                    if (!room.getMember().getId().equals(member.getId())) throw replyForbidden();
                }
                case OWNER -> assertStoreOwner(room, member);
                case ADMIN -> {
                    if (room.getType() != ChatRoom.RoomType.SUPPORT || !member.isAdmin()) throw replyForbidden();
                }
            }
            if (room.getType() == ChatRoom.RoomType.STORE) findMessageableStore(room.getStoreId());
            assertNotBlocked(room);
        }
        return append(room, requestedRole, member.getId(), content, clientMessageId, null, null, replyToMessageId);
    }

    private static ChatException replyForbidden() {
        return new ChatException("이 대화에 답장할 권한이 없어요.", HttpStatus.FORBIDDEN);
    }

    private SenderRole directWriter(ChatRoom room, Member viewer) {
        SenderRole role = requireDirectParticipant(room, viewer);
        Member counterpart = directCounterpart(room, role);
        assertNotBlocked(room);
        if (!messageableMember(viewer) || !messageableMember(counterpart)) throw directUnavailable();
        if (room.getLastMessageAt() == null) profiles.requireDirectMessagePermission(counterpart.getId(), viewer.getId());
        return role;
    }

    @Transactional
    public ConversationThreadResponse openSupportConversation(Member member) {
        ChatRoom room = findOrCreateSupportRoom(member);
        room.markRead(SenderRole.MEMBER);
        ChatHistoryResponse window = recentWindow(room.getId(), member.getId());
        return ConversationThreadResponse.from(
                room, ConversationSummaryResponse.SUPPORT_NAME, MEMBER_VIEWER_ROLE, true,
                window);
    }

    /** GET은 방 생성·읽음 변경 없이 조회한다. 새 방을 여는 동작은 POST/open 전용이다. */
    public ConversationThreadResponse getSupportConversation(Member member) {
        ChatRoom room = roomRepository.findByMemberIdAndType(member.getId(), ChatRoom.RoomType.SUPPORT)
                .orElseThrow(() -> new ChatException("대화를 아직 시작하지 않았어요.", HttpStatus.NOT_FOUND));
        return threadForMember(room);
    }

    public ConversationThreadResponse getStoreConversation(Member member, Long storeId) {
        ChatRoom room = roomRepository.findByMemberIdAndTypeAndStoreId(member.getId(), ChatRoom.RoomType.STORE, storeId)
                .orElseThrow(() -> new ChatException("대화를 아직 시작하지 않았어요.", HttpStatus.NOT_FOUND));
        return threadForMember(room);
    }

    public ConversationThreadResponse getRoomAsOwner(Member owner, Long roomId) {
        ChatRoom room = findRoom(roomId);
        assertStoreOwner(room, owner);
        ChatHistoryResponse window = recentWindow(roomId, owner.getId());
        return threadForResponder(room, owner, OWNER_VIEWER_ROLE, isStoreMessageable(room.getStoreId()), window);
    }

    public record StoreReplyQuestion(Long storeId, Long messageId, String question) {}

    public StoreReplyQuestion getStoreReplyQuestion(Member owner, Long roomId) {
        ChatIntroService.requireStoreFaqPro(owner);
        ChatRoom room = findRoom(roomId);
        assertStoreOwner(room, owner);
        findMessageableStore(room.getStoreId());
        assertNotBlocked(room);
        var latest = messageRepository.findByRoomIdOrderByIdDesc(roomId, PageRequest.of(0, 1)).getContent();
        if (latest.isEmpty()) return new StoreReplyQuestion(room.getStoreId(), null, null);
        var message = latest.getFirst();
        boolean canDraft = message.getSenderRole() == SenderRole.MEMBER && !message.isRetracted() && !message.isPurged()
                && message.getImageKey() == null && !hiddenRepository.existsByMemberIdAndMessageId(owner.getId(), message.getId());
        return new StoreReplyQuestion(room.getStoreId(), message.getId(), canDraft ? message.getContent() : null);
    }

    public List<ChatMessageResponse> getRoomAsAdmin(Long roomId) {
        return getRoomAsAdmin(roomId, null);
    }

    public List<ChatMessageResponse> getRoomAsAdmin(Long roomId, Long viewerId) {
        requireType(findRoom(roomId), ChatRoom.RoomType.SUPPORT);
        return recentWindow(roomId, viewerId).getMessages();
    }

    /** 가게 문의방은 손님·가게 조합마다 하나다. 회원 행 잠금이 첫 동시 생성을 직렬화한다. */
    @Transactional
    public ChatRoom openStoreRoom(Member member, Long storeId) {
        return findOrCreateStoreRoom(member, storeId);
    }

    private ChatRoom findOrCreateStoreRoom(Member member, Long storeId) {
        Member activeMember = memberRepository.findActiveByIdForUpdate(member.getId())
                .orElseThrow(() -> new ChatException("회원을 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        return roomRepository.findStoreChatForUpdate(
                        activeMember.getId(), ChatRoom.RoomType.STORE, storeId)
                .orElseGet(() -> {
                    Store store = findMessageableStore(storeId);
                    if (store.getOwner() != null && store.getOwner().getId().equals(activeMember.getId())) {
                        throw new ChatException("내 가게에는 문의를 보낼 수 없어요.", HttpStatus.BAD_REQUEST);
                    }
                    return roomRepository.save(ChatRoom.builder()
                            .member(activeMember)
                            .type(ChatRoom.RoomType.STORE)
                            .storeId(store.getId())
                            .storeNameSnapshot(store.getName())
                            .build());
                });
    }

    @Transactional
    public ConversationThreadResponse openStoreConversation(Member member, Long storeId) {
        ChatRoom room = findOrCreateStoreRoom(member, storeId);
        room.markRead(SenderRole.MEMBER);
        return threadForMember(room);
    }

    @Transactional
    public ChatMessageResponse sendAsMemberToStore(
            Member member, Long storeId, String content, String clientMessageId) {
        return sendAsMemberToStore(member, storeId, content, clientMessageId, null);
    }

    @Transactional
    public ChatMessageResponse sendAsMemberToStore(Member member, Long storeId, String content, String clientMessageId,
                                                  ChatIntroService.AutomaticReply suggested) {
        ChatRoom room = findOrCreateStoreRoom(member, storeId);
        Store store = findMessageableStore(storeId);
        assertNotBlocked(room);
        return append(room, SenderRole.MEMBER, member.getId(), content, clientMessageId, store, suggested);
    }

    /** 내 고객 대화와 내가 소유한 가게 받은 문의를 합친 전체 배지 수. */
    public long totalUnreadCount(Member member) {
        long memberUnread = roomRepository.sumMemberUnread(member.getId());
        List<Long> storeIds = ownedStoreIds(member);
        long ownerUnread = storeIds.isEmpty() ? 0 : roomRepository.sumOwnerUnread(
                ChatRoom.RoomType.STORE, storeIds);
        long adminUnread = member.getRole() == Role.ADMIN
                ? roomRepository.sumAdminUnread(ChatRoom.RoomType.SUPPORT) : 0;
        return memberUnread + roomRepository.sumDirectPeerUnread(member.getId()) + ownerUnread + adminUnread;
    }

    /** 사장님 받은 문의. 가게가 폐업해도 과거 대화를 읽을 수 있어 전체 소유 가게를 사용한다. */
    public Page<ConversationSummaryResponse> listStoreInbox(Member owner, int page) {
        return listStoreInbox(owner, page, false);
    }

    public Page<ConversationSummaryResponse> listStoreInbox(Member owner, int page, boolean hidden) {
        return listStoreInbox(owner, page, hidden, null);
    }

    public Page<ConversationSummaryResponse> listStoreInbox(Member owner, int page, boolean hidden, StoreInquiryReplyState replyState) {
        Pageable pageable = PageRequest.of(Math.max(page, 0), ROOM_PAGE_SIZE);
        List<Long> storeIds = ownedStoreIds(owner);
        if (storeIds.isEmpty()) return Page.empty(pageable);
        Page<ChatRoom> rooms = replyState == null
                ? roomRepository.findVisibleStoreInbox(ChatRoom.RoomType.STORE, storeIds, owner.getId(), hidden, pageable)
                : roomRepository.findVisibleStoreInboxByReplyState(ChatRoom.RoomType.STORE, storeIds, owner.getId(), hidden, replyState.name(), pageable);
        Map<Long, String> previews = missingPreviewFallbacks(rooms.getContent());
        Map<Long, Store> stores = storesForRooms(rooms.getContent());
        Map<Long, String> personalPreviews = personalPreviewOverrides(rooms.getContent(), owner.getId());
        Map<Long, StoreInquiryReplyState> states = new HashMap<>();
        if (rooms.hasContent()) {
            var lastMessages = messageRepository.findStoreInquiryMessages(rooms.map(ChatRoom::getId).getContent(), owner.getId());
            for (var last : lastMessages) {
                if (last.getSenderRole() == SenderRole.MEMBER) states.put(last.getRoomId(), StoreInquiryReplyState.NEEDS_REPLY);
                else if (ChatMessage.isStoreAiReply(last.getSenderRole(), last.getClientMessageId()))
                    states.put(last.getRoomId(), StoreInquiryReplyState.AI_ANSWERED);
            }
        }
        return rooms.map(room -> withPersonalPreview(ConversationSummaryResponse.forOwner(
                room, previews.get(room.getId()), storeImage(stores.get(room.getStoreId()))).toBuilder()
                .replyState(states.get(room.getId())).build(), personalPreviews));
    }

    @Transactional
    public ConversationThreadResponse readRoomAsOwner(Member owner, Long roomId) {
        ChatRoom room = findRoomForUpdate(roomId);
        assertStoreOwner(room, owner);
        room.markRead(SenderRole.OWNER);
        ChatHistoryResponse window = recentWindow(roomId, owner.getId());
        return threadForResponder(room, owner, OWNER_VIEWER_ROLE, isStoreMessageable(room.getStoreId()), window);
    }

    @Transactional
    public ChatMessageResponse sendAsOwner(
            Member owner, Long roomId, String content, String clientMessageId) {
        ChatRoom room = findRoomForUpdate(roomId);
        assertStoreOwner(room, owner);
        findMessageableStore(room.getStoreId());
        assertNotBlocked(room);
        return append(room, SenderRole.OWNER, owner.getId(), content, clientMessageId);
    }

    // 관리자

    public Page<ChatRoomResponse> listRoomsForAdmin(int page) {
        return listRoomsForAdmin(page, null);
    }

    public Page<ChatRoomResponse> listRoomsForAdmin(int page, Long viewerId) {
        Pageable pageable = PageRequest.of(Math.max(page, 0), ROOM_PAGE_SIZE);
        Page<ChatRoom> rooms = roomRepository.findAllForAdmin(
                ChatRoom.RoomType.SUPPORT, pageable);
        Map<Long, String> previews = missingPreviewFallbacks(rooms.getContent());
        Map<Long, String> personalPreviews = personalPreviewOverrides(rooms.getContent(), viewerId);
        return rooms.map(room -> {
            var response = ChatRoomResponse.from(room, previews.get(room.getId()));
            return personalPreviews.containsKey(room.getId())
                    ? response.toBuilder().lastMessagePreview(personalPreviews.get(room.getId())).build() : response;
        });
    }

    @Transactional
    public List<ChatMessageResponse> readRoomAsAdmin(Long roomId) {
        return readSupportMessagesAsAdmin(roomId, null);
    }

    @Transactional
    public List<ChatMessageResponse> readRoomAsAdmin(Long roomId, Long viewerId) {
        return readSupportMessagesAsAdmin(roomId, viewerId);
    }

    private List<ChatMessageResponse> readSupportMessagesAsAdmin(Long roomId, Long viewerId) {
        ChatRoom room = findRoomForUpdate(roomId);
        requireType(room, ChatRoom.RoomType.SUPPORT);
        room.markRead(SenderRole.ADMIN);
        return recentWindow(roomId, viewerId).getMessages();
    }

    /** 열린 관리자 메신저에 새 문의가 도착한 경우 별도 POST로 읽음 축을 맞춘다. */
    @Transactional
    public void markRoomReadAsAdmin(Long roomId) {
        markRoomReadAsAdmin(roomId, null);
    }

    @Transactional
    public void markRoomReadAsAdmin(Long roomId, Long readThroughId) {
        ChatRoom room = findRoomForUpdate(roomId);
        requireType(room, ChatRoom.RoomType.SUPPORT);
        markReadThrough(room, SenderRole.ADMIN, readThroughId);
    }

    /** 관리자 고객지원의 증분 조회. 가게 대화는 신고 문맥 조회로만 검토하고 읽음 수는 바꾸지 않는다. */
    public List<ChatMessageResponse> getNewMessagesAsAdmin(Long roomId, Long afterId) {
        return getNewMessagesAsAdmin(roomId, afterId, null);
    }

    public List<ChatMessageResponse> getNewMessagesAsAdmin(Long roomId, Long afterId, Long viewerId) {
        requireType(findRoom(roomId), ChatRoom.RoomType.SUPPORT);
        return getNewMessages(roomId, afterId, viewerId);
    }

    @Transactional
    public ChatMessageResponse sendAsAdmin(Member admin, Long roomId, String content) {
        return sendAdminMessage(admin, roomId, content, null);
    }

    @Transactional
    public ChatMessageResponse sendAsAdmin(
            Member admin, Long roomId, String content, String clientMessageId) {
        return sendAdminMessage(admin, roomId, content, clientMessageId);
    }

    private ChatMessageResponse sendAdminMessage(
            Member admin, Long roomId, String content, String clientMessageId) {
        ChatRoom room = findRoomForUpdate(roomId);
        requireType(room, ChatRoom.RoomType.SUPPORT);
        return append(room, SenderRole.ADMIN, admin.getId(), content, clientMessageId);
    }

    public long adminWaitingRoomCount() {
        return roomRepository.countRoomsWaitingForAdmin(ChatRoom.RoomType.SUPPORT);
    }

    // 폴링 (양쪽 공용)

    /** 최대 50건을 오래된 순서로 반환하고 마지막 ID로 이어 조회한다. 증분 조회는 읽음 상태를 바꾸지 않는다. */
    public List<ChatMessageResponse> getNewMessages(Long roomId, Long afterId) {
        return getNewMessages(roomId, afterId, null);
    }

    public List<ChatMessageResponse> getNewMessages(Long roomId, Long afterId, Long viewerId) {
        long cursor = afterId == null ? 0L : Math.max(0L, afterId);
        var slice = messageRepository.findByRoomIdAndIdGreaterThanOrderByIdAsc(
                roomId, cursor, PageRequest.of(0, PAGE_SIZE));
        var batch = messageResponses(slice.getContent(), viewerId);
        if (!needsVisibleWindow(slice, batch)) return batch;
        if (slice.hasNext()) {
            var visible = messageRepository.findVisibleWindow(roomId, viewerId, cursor, Long.MAX_VALUE,
                    PageRequest.of(0, PAGE_SIZE, Sort.by("id").ascending()));
            if (!visible.isEmpty()) return messageResponses(visible.getContent(), viewerId);
            // 모두 숨겨진 방에서도 다음 폴링이 같은 과거 구간을 반복하지 않도록 마지막 ID만 남겨요.
            var last = messageRepository.findByRoomIdOrderByIdDesc(roomId, PageRequest.of(0, 1));
            return messageResponses(last.getContent(), viewerId).stream().filter(ChatMessageResponse::isHidden).toList();
        }
        return batch.stream().filter(item -> !item.isHidden() || item == batch.getLast()).toList();
    }

    /** 위로 스크롤할 때만 부르는 오래된 메시지 cursor 조회. 전체 건수 집계는 하지 않는다. */
    public ChatHistoryResponse getOlderMessages(Long roomId, Long beforeId, int requestedSize) {
        return getOlderMessages(roomId, beforeId, requestedSize, null);
    }

    public ChatHistoryResponse getOlderMessages(Long roomId, Long beforeId, int requestedSize, Long viewerId) {
        if (beforeId == null || beforeId <= 0) {
            throw new ChatException("메시지 기준값이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }
        int size = Math.clamp(requestedSize, 10, PAGE_SIZE);
        var slice = messageRepository.findByRoomIdAndIdLessThanOrderByIdDesc(
                roomId, beforeId, PageRequest.of(0, size));
        return historyWindow(roomId, viewerId, beforeId, slice);
    }

    public ConversationThreadResponse getSearchContext(Member member, Long roomId, Long messageId) {
        assertHistoryAccess(roomId, member);
        ChatRoom room = findRoom(roomId);
        boolean customer = room.getMember().getId().equals(member.getId());
        boolean support = room.getType() == ChatRoom.RoomType.SUPPORT;
        var history = getOlderMessages(roomId, messageId + 1, PAGE_SIZE, member.getId());
        if (room.getType() == ChatRoom.RoomType.DIRECT) return directThread(room, member, history);
        return customer ? threadForMember(room, history) : threadForResponder(room, member,
                support ? "ADMIN" : OWNER_VIEWER_ROLE, support || isStoreMessageable(room.getStoreId()), history);
    }

    public void assertHistoryAccess(Long roomId, Member member) {
        ChatRoom room = findRoom(roomId);
        if (member.isAdmin() && room.getType() == ChatRoom.RoomType.SUPPORT) return;
        assertParticipant(roomId, member);
    }

    /** 그 방이 이 회원의 것인지. 손님 경로에서 방 ID 를 받을 때 쓴다. */
    public void assertOwnedBy(Long roomId, Member member) {
        ChatRoom room = findRoom(roomId);
        if (!room.getMember().getId().equals(member.getId())) {
            throw new ChatException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
        }
    }

    /** 통합 메신저 폴링용 참가자 확인. 회원 본인 또는 해당 가게 소유자만 통과한다. */
    public void assertParticipant(Long roomId, Member member) {
        ChatRoom room = findRoom(roomId);
        if (room.getType() == ChatRoom.RoomType.DIRECT) {
            requireDirectParticipant(room, member);
            return;
        }
        if (room.getMember().getId().equals(member.getId())) return;
        if (room.getType() == ChatRoom.RoomType.STORE && ownsStore(room.getStoreId(), member)) return;
        throw new ChatException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
    }

    /** 활성 화면이 새 메시지를 실제로 받은 뒤 호출한다. 회원/사장님 읽음 축을 섞지 않는다. */
    @Transactional
    public void markReadAsParticipant(Long roomId, Member member, String viewerRole) {
        markReadAsParticipant(roomId, member, viewerRole, null);
    }

    @Transactional
    public void markReadAsParticipant(Long roomId, Member member, String viewerRole, Long readThroughId) {
        ChatRoom room = findRoomForUpdate(roomId);
        if (room.getType() == ChatRoom.RoomType.DIRECT) {
            SenderRole role = requireDirectParticipant(room, member);
            if (!role.name().equalsIgnoreCase(viewerRole)) throw new ChatException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
            markReadThrough(room, role, readThroughId);
            return;
        }
        if (OWNER_VIEWER_ROLE.equalsIgnoreCase(viewerRole)) {
            assertStoreOwner(room, member);
            markReadThrough(room, SenderRole.OWNER, readThroughId);
            return;
        }
        if (!MEMBER_VIEWER_ROLE.equalsIgnoreCase(viewerRole)) {
            throw new ChatException("읽음 처리 역할이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }
        if (!room.getMember().getId().equals(member.getId())) {
            throw new ChatException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
        }
        markReadThrough(room, SenderRole.MEMBER, readThroughId);
    }

    // 내부

    private SenderRole requireDirectParticipant(ChatRoom room, Member viewer) {
        SenderRole role = room.directRole(viewer.getId());
        if (role == null) throw new ChatException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
        return role;
    }

    private static Member directCounterpart(ChatRoom room, SenderRole role) {
        return role == SenderRole.MEMBER ? room.getDirectPeer() : room.getMember();
    }

    private Member lockDirectMember(Long id) {
        return memberRepository.findActiveByIdForUpdate(id).filter(ChatService::messageableMember)
                .orElseThrow(ChatService::directUnavailable);
    }

    private static boolean messageableMember(Member member) {
        return !member.isDeleted() && !member.isSuspended() && !member.isAccountProtected() && member.isTermsAgreed();
    }

    private static ChatException directUnavailable() {
        return new ChatException("현재 메시지를 보낼 수 없는 대화예요.", HttpStatus.FORBIDDEN);
    }

    private static String directName(PublicReviewAuthor profile) {
        return profile == null ? "회원" : profile.nickname();
    }

    private ConversationThreadResponse directThread(ChatRoom room, Member viewer, ChatHistoryResponse history) {
        SenderRole role = requireDirectParticipant(room, viewer);
        Member counterpart = directCounterpart(room, role);
        var profile = profileAuthors.reviewAuthors(List.of(counterpart.getId()), viewer).get(counterpart.getId());
        boolean canSend = messageableMember(viewer) && messageableMember(counterpart)
                && (room.getLastMessageAt() != null || profiles.canStartDirectMessage(counterpart.getId(), viewer.getId()));
        var thread = ConversationThreadResponse.from(room, directName(profile), role.name(), canSend, history);
        return thread.toBuilder().counterpartPublicProfileId(profile == null ? null : profile.publicId())
                .counterpartProfileImage(profile == null ? null : profile.avatarUrl())
                .counterpartBadges(profile == null ? null : profile.badges())
                .sendDisabledReason(!canSend && !thread.isBlocked() ? "DIRECT_UNAVAILABLE" : thread.getSendDisabledReason())
                .build();
    }

    /** 송신과 같은 방 잠금 안에서 권한 확인 후 호출한다. cursor 없는 기존 요청은 전체 읽음이다. */
    private void markReadThrough(ChatRoom room, SenderRole reader, Long readThroughId) {
        if (readThroughId == null) {
            room.markRead(reader);
            return;
        }
        if (readThroughId == 0L) return;
        if (readThroughId < 0L || messageRepository.findByIdAndRoomId(readThroughId, room.getId()).isEmpty()) {
            throw new ChatException("읽음 기준값이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }
        room.markRead(reader, messageRepository.countUnreadAfter(room.getId(), readThroughId, reader));
    }

    private ChatRoom findRoom(Long roomId) {
        return roomRepository.findById(roomId)
                .orElseThrow(() -> new ChatException("대화를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private ChatRoom findRoomForUpdate(Long roomId) {
        return roomRepository.findByIdForUpdate(roomId)
                .orElseThrow(() -> new ChatException("대화를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private ChatHistoryResponse recentWindow(Long roomId, Long viewerId) {
        var slice = messageRepository.findByRoomIdOrderByIdDesc(
                roomId, PageRequest.of(0, PAGE_SIZE));
        return historyWindow(roomId, viewerId, Long.MAX_VALUE, slice);
    }

    // 일부 메시지만 지운 짧은 대화에서는 기존 개별 삭제 ID와 커서를 유지해요.
    private static boolean needsVisibleWindow(Slice<ChatMessage> slice, List<ChatMessageResponse> messages) {
        long hidden = messages.stream().filter(ChatMessageResponse::isHidden).count();
        return hidden > 1 || (hidden == 1 && slice.hasNext());
    }

    private ChatHistoryResponse historyWindow(Long roomId, Long viewerId, long beforeId, Slice<ChatMessage> slice) {
        List<ChatMessageResponse> desc = messageResponses(slice.getContent(), viewerId);
        if (!slice.hasNext() && desc.stream().allMatch(ChatMessageResponse::isHidden)) {
            return ChatHistoryResponse.of(List.of(), false, null);
        }
        if (needsVisibleWindow(slice, desc)) {
            if (slice.hasNext()) {
                slice = messageRepository.findVisibleWindow(roomId, viewerId, 0L, beforeId,
                        PageRequest.of(0, slice.getSize(), Sort.by("id").descending()));
                desc = messageResponses(slice.getContent(), viewerId);
            } else {
                desc = desc.stream().filter(item -> !item.isHidden()).toList();
            }
        }
        // 저장소는 최신부터 주고 화면은 오래된 것부터 그린다 — 뒤집는 곳을 한 군데로 모은다.
        List<ChatMessageResponse> messages = desc.reversed();
        Long nextBeforeId = messages.isEmpty() ? null : messages.getFirst().getId();
        return ChatHistoryResponse.of(messages, slice.hasNext(), nextBeforeId);
    }

    /**
     * 메시지를 넣고 방 요약을 갱신한다.
     *
     * <p>둘이 <b>같은 트랜잭션</b>이어야 한다. 메시지만 들어가고 {@code lastMessageAt} 이 안 바뀌면
     * 관리자 목록에서 그 방이 아래에 그대로 남아 답을 못 받는다.
     */
    private ChatMessageResponse append(
            ChatRoom room, SenderRole sender, Long senderId, String content, String clientMessageId) {
        return append(room, sender, senderId, content, clientMessageId, null, null);
    }

    private ChatMessageResponse append(ChatRoom room, SenderRole sender, Long senderId, String content,
                                       String clientMessageId, Store answeringStore, ChatIntroService.AutomaticReply suggested) {
        return append(room, sender, senderId, content, clientMessageId, answeringStore, suggested, null);
    }

    private ChatMessageResponse append(ChatRoom room, SenderRole sender, Long senderId, String content,
                                       String clientMessageId, Store answeringStore, ChatIntroService.AutomaticReply suggested,
                                       Long replyToMessageId) {
        String trimmed = content == null ? "" : content.trim();
        if (trimmed.isEmpty()) {
            throw new ChatException("내용을 입력해주세요.");
        }

        String normalizedClientId = clientMessageId == null || clientMessageId.isBlank()
                ? null : clientMessageId.trim();
        if (normalizedClientId != null) {
            if (normalizedClientId.startsWith(ChatMessage.STORE_AI_REPLY_PREFIX)) throw new ChatException("올바른 메시지 식별자가 아니에요.");
            var existing = messageRepository.findByRoomIdAndSenderMemberIdAndClientMessageId(
                    room.getId(), senderId, normalizedClientId);
            if (existing.isPresent()) return messageResponses(List.of(existing.get()), senderId).getFirst();
        }

        validateReplyTarget(room, senderId, replyToMessageId);
        ChatMessage saved = messageRepository.save(ChatMessage.builder()
                .room(room)
                .senderRole(sender)
                .senderMemberId(senderId)
                .clientMessageId(normalizedClientId)
                .replyToMessageId(replyToMessageId)
                .content(trimmed)
                .build());

        room.onMessageSent(sender, LocalDateTime.now(Clock.systemDefaultZone()), trimmed);
        log.info("Chat message sent: roomId={}, sender={}", room.getId(), sender);
        if (answeringStore != null) appendStoreAiReply(room, saved, answeringStore, suggested);
        return messageResponses(List.of(saved), senderId).getFirst();
    }

    private void validateReplyTarget(ChatRoom room, Long senderId, Long messageId) {
        if (messageId == null) return;
        // 방 잠금 아래에서 원문 상태를 확인하고 답장에는 ID만 남긴다.
        var target = messageRepository.findByIdAndRoomId(messageId, room.getId());
        if (target.isEmpty() || target.get().isRetracted() || target.get().isPurged() || isMessageHidden(senderId, messageId))
            throw new ChatException("답장할 메시지를 찾을 수 없어요.", HttpStatus.NOT_FOUND);
    }

    private void appendStoreAiReply(ChatRoom room, ChatMessage question, Store store, ChatIntroService.AutomaticReply suggested) {
        String answer = intro.customerAutoReply(store, question.getContent(), suggested);
        if (answer == null) return;
        messageRepository.save(ChatMessage.builder().room(room).senderRole(SenderRole.OWNER)
                .senderMemberId(store.getOwner().getId()).clientMessageId(ChatMessage.STORE_AI_REPLY_PREFIX + question.getId())
                .content(answer).build());
        room.onStoreAiReplySent(LocalDateTime.now(Clock.systemDefaultZone()), answer);
    }

    /** 한 메시지 창의 발신 역할만 표시한다. 지원 담당자의 개인 계정 정보는 조회하지 않는다. */
    private List<ChatMessageResponse> messageResponses(List<ChatMessage> messages, Long viewerId) {
        List<Long> ids = messages.stream().flatMap(item -> Stream.of(item.getId(), item.getReplyToMessageId()))
                .filter(Objects::nonNull).distinct().toList();
        Set<Long> hiddenIds = viewerId == null || ids.isEmpty() ? Set.of()
                : Set.copyOf(hiddenRepository.findHiddenMessageIds(viewerId, ids));
        return messages.stream().map(item -> ChatMessageResponse.from(item, viewerId,
                item.getId() != null && hiddenIds.contains(item.getId()),
                item.getReplyToMessageId() != null && hiddenIds.contains(item.getReplyToMessageId()))).toList();
    }

    public boolean isMessageHidden(Long viewerId, Long messageId) {
        return hiddenRepository.existsByMemberIdAndMessageId(viewerId, messageId);
    }

    private Map<Long, String> personalPreviewOverrides(List<ChatRoom> rooms, Long viewerId) {
        if (viewerId == null || rooms.isEmpty()) return Map.of();
        List<Long> roomIds = hiddenRepository.findHiddenRoomIds(viewerId, rooms.stream().map(ChatRoom::getId).toList());
        if (roomIds.isEmpty()) return Map.of();
        Map<Long, String> previews = new HashMap<>();
        roomIds.forEach(id -> previews.put(id, "메시지를 나에게만 삭제했어요."));
        for (var message : messageRepository.findLatestVisibleByRoomIds(roomIds, viewerId)) {
            previews.put(message.getRoom().getId(), ChatMessageResponse.from(message, viewerId).listPreview());
        }
        return previews;
    }

    private ConversationSummaryResponse withPersonalPreview(ConversationSummaryResponse response, Map<Long, String> previews) {
        return previews.containsKey(response.getRoomId())
                ? response.toBuilder().lastMessagePreview(previews.get(response.getRoomId())).build() : response;
    }

    /** 기존 방의 요약 칼럼이 비어 있을 때만, 이미 권한 확인한 한 페이지의 마지막 실제 메시지를 읽는다. */
    private Map<Long, String> missingPreviewFallbacks(List<ChatRoom> rooms) {
        List<Long> roomIds = rooms.stream()
                .filter(room -> room.getLastMessagePreview() == null
                        || room.getLastMessagePreview().isBlank())
                .map(ChatRoom::getId).distinct().toList();
        if (roomIds.isEmpty()) return Map.of();
        Map<Long, String> previews = new HashMap<>();
        for (ChatMessage message : messageRepository.findLatestByRoomIds(roomIds)) {
            if (message.getRoom() != null && roomIds.contains(message.getRoom().getId())) {
                previews.put(message.getRoom().getId(), ChatMessageResponse.from(message).listPreview());
            }
        }
        return previews;
    }

    /** 대표 사진과 사업자 표시 상태를 페이지별로 일괄 조회한다. */
    private Map<Long, Store> storesForRooms(List<ChatRoom> rooms) {
        List<Long> storeIds = rooms.stream().map(ChatRoom::getStoreId)
                .filter(Objects::nonNull).distinct().toList();
        if (storeIds.isEmpty()) return Map.of();
        Map<Long, Store> stores = new HashMap<>();
        for (Store store : storeRepository.findAllById(storeIds)) {
            stores.put(store.getId(), store);
        }
        return stores;
    }

    private static String storeImage(Store store) {
        return store == null || store.getMainImageUrl() == null || store.getMainImageUrl().isBlank() ? null : store.getMainImageUrl();
    }

    private static boolean verifiedStore(Store store) {
        return acceptsStoreMessages(store) && MemberBadges.hasVisibleBusinessVerification(store.getOwner());
    }

    private ConversationThreadResponse threadForMember(ChatRoom room) {
        return threadForMember(room, recentWindow(room.getId(), room.getMember().getId()));
    }

    private static MemberBadges administratorStoreBadge(Store store) {
        if (!acceptsStoreMessages(store)) return null;
        var ownerBadge = MemberBadges.visibleFor(store.getOwner());
        return ownerBadge != null && ownerBadge.administrator() ? new MemberBadges(true, false, false) : null;
    }

    private ConversationThreadResponse threadForMember(ChatRoom room, ChatHistoryResponse window) {
        String title = room.getType() == ChatRoom.RoomType.SUPPORT
                ? ConversationSummaryResponse.SUPPORT_NAME : room.getStoreNameSnapshot();
        Store store = room.getType() == ChatRoom.RoomType.STORE
                ? storeRepository.findById(room.getStoreId()).orElse(null) : null;
        var thread = ConversationThreadResponse.from(
                room, title, MEMBER_VIEWER_ROLE, room.getType() == ChatRoom.RoomType.SUPPORT
                        || acceptsStoreMessages(store),
                window, storeImage(store), verifiedStore(store));
        if (store == null) return thread;
        String publicId = !store.isDeleted() && store.getStatus() == StoreStatus.ACTIVE ? store.getPublicId() : null;
        return thread.toBuilder().storePublicId(publicId).counterpartBadges(administratorStoreBadge(store)).build();
    }

    private ConversationThreadResponse threadForResponder(ChatRoom room, Member viewer, String role, boolean canSend, ChatHistoryResponse window) {
        var counterpart = room.getMember();
        var profile = profileAuthors.reviewAuthors(List.of(counterpart.getId()), viewer).get(counterpart.getId());
        return ConversationThreadResponse.from(room, counterpart.getName(), role, canSend, window).toBuilder()
                .counterpartPublicProfileId(profile == null ? null : profile.publicId()).build();
    }

    private static boolean acceptsStoreMessages(Store store) {
        return store != null && !store.isPersonalRegistration() && !store.isDeleted() && !store.isSuspended();
    }

    private Store findMessageableStore(Long storeId) {
        Store store = storeRepository.findById(storeId)
                .orElseThrow(() -> new ChatException("가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        if (!acceptsStoreMessages(store)) {
            throw new ChatException("현재 문의를 받을 수 없는 가게예요.", HttpStatus.CONFLICT);
        }
        return store;
    }

    private boolean isStoreMessageable(Long storeId) {
        if (storeId == null) return false;
        return storeRepository.findById(storeId)
                .map(ChatService::acceptsStoreMessages)
                .orElse(false);
    }

    private List<Long> ownedStoreIds(Member owner) {
        // 가게의 과거 소유 관계만 남아 있어도 USER·ADMIN 계정은 사장님 받은 문의를
        // 볼 수 없어야 한다. 역할 강등 뒤 목록·배지에서 방이 다시 보이는 것을 막는다.
        if (owner == null || !owner.isBusiness()) return List.of();
        return storeRepository.findByOwnerId(owner.getId()).stream()
                .map(Store::getId)
                .distinct()
                .toList();
    }

    private boolean ownsStore(Long storeId, Member owner) {
        if (storeId == null || owner == null || !owner.isBusiness()) return false;
        return storeRepository.findById(storeId)
                .map(Store::getOwner)
                .map(Member::getId)
                .filter(owner.getId()::equals)
                .isPresent();
    }

    private void assertStoreOwner(ChatRoom room, Member owner) {
        requireType(room, ChatRoom.RoomType.STORE);
        if (!ownsStore(room.getStoreId(), owner)) {
            throw new ChatException("가게 문의를 볼 권한이 없어요.", HttpStatus.FORBIDDEN);
        }
    }

    private void assertNotBlocked(ChatRoom room) {
        if (room.isBlocked()) {
            throw new ChatException("차단된 대화에는 새 메시지를 보낼 수 없어요.", HttpStatus.CONFLICT);
        }
    }

    private void requireType(ChatRoom room, ChatRoom.RoomType expected) {
        if (room.getType() != expected) {
            throw new ChatException("대화 유형이 올바르지 않아요.", HttpStatus.FORBIDDEN);
        }
    }
}
