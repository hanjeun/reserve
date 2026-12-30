package kr.it.reserve.chat;

import jakarta.persistence.EntityManager;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.entity.*;
import kr.it.reserve.chat.repository.*;
import kr.it.reserve.chat.service.ChatMessageVisibilityService;
import kr.it.reserve.chat.service.ChatModerationService;
import kr.it.reserve.chat.service.ChatReportAuditService;
import kr.it.reserve.chat.service.ChatRetractionService;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.*;

@DataJpaTest(showSql = false, properties = "spring.datasource.driver-class-name=org.h2.Driver")
@Import({ChatService.class, ChatMessageVisibilityService.class, ChatRetractionService.class, ChatModerationService.class})
class ChatMessageVisibilityTest {
    @Autowired EntityManager em;
    @Autowired ChatModerationService moderation;
    @MockitoBean ChatReportAuditService audit;
    @MockitoBean kr.it.reserve.file.service.UploadTransactions uploads;
    @Autowired ChatService chats;
    @MockitoBean ChatIntroService intro;
    @MockitoBean FeedService profiles;
    @Autowired ChatMessageVisibilityService visibility;
    @Autowired ChatRetractionService retractions;
    @Autowired ChatRoomRepository rooms;
    @Autowired ChatMessageRepository messages;
    @Autowired ChatMessageHiddenRepository hidden;
    @Autowired MemberRepository members;

    @Test void replyKeepsOnlyASameRoomReferenceThroughRetryAndPrivacyChanges() {
        var viewer = member("reply-viewer", Role.USER);
        var admin = member("reply-admin", Role.ADMIN);
        var stranger = member("reply-stranger", Role.USER);
        var room = room(viewer);
        var otherRoom = room(stranger);
        var source = message(room, admin, "상대의 원문");
        var unrelated = message(otherRoom, stranger, "다른 방의 원문");

        assertThatThrownBy(() -> chats.sendReply(stranger, room.getId(), SenderRole.MEMBER, "본문", "foreign-viewer", source.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.FORBIDDEN);
        assertThatThrownBy(() -> chats.sendReply(viewer, room.getId(), SenderRole.MEMBER, "본문", "foreign-source", unrelated.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);

        var result = chats.sendReply(viewer, room.getId(), SenderRole.MEMBER, "독립된 답장", "retry-reply", source.getId());
        assertThat(result.getReplyToMessageId()).isEqualTo(source.getId());
        assertThat(result.getContent()).isEqualTo("독립된 답장");
        assertThat(chats.getNewMessages(room.getId(), 0L, admin.getId()).getLast().getReplyToMessageId()).isEqualTo(source.getId());

        visibility.hide(viewer, room.getId(), source.getId());
        assertThat(chats.sendReply(viewer, room.getId(), SenderRole.MEMBER, "독립된 답장", "retry-reply", source.getId()).getId())
                .isEqualTo(result.getId());
        assertThatThrownBy(() -> chats.sendReply(viewer, room.getId(), SenderRole.MEMBER, "추가 답장", "hidden-source", source.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(chats.getNewMessages(room.getId(), 0L, viewer.getId()).getFirst().getContent()).isNull();
        assertThat(chats.getNewMessages(room.getId(), 0L, viewer.getId()).getLast().getContent()).isEqualTo("독립된 답장");

        source.retract(LocalDateTime.now(), 1L);
        assertThatThrownBy(() -> chats.sendReply(admin, room.getId(), SenderRole.ADMIN, "취소된 글에 답장", "retracted-source", source.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test void privateDeletionSurvivesReloadButNeverChangesCounterpartOriginalOrEvidence() {
        var viewer = member("viewer", Role.USER);
        var admin = member("operator", Role.ADMIN);
        var room = room(viewer);
        var original = message(room, admin, "보존할 상대 메시지");
        room.onMessageSent(SenderRole.ADMIN, original.getCreatedAt(), original.getContent());

        var result = visibility.hide(viewer, room.getId(), original.getId());
        visibility.hide(viewer, room.getId(), original.getId());
        hidden.flush();

        assertThat(result.isHidden()).isTrue();
        assertThat(result.getContent()).isNull();
        assertThat(result.getImageUrl()).isNull();
        assertThat(hidden.count()).isEqualTo(1);
        var own = chats.getNewMessages(room.getId(), 0L, viewer.getId());
        var counterpart = chats.getNewMessages(room.getId(), 0L, admin.getId());
        assertThat(own).extracting(ChatMessageResponse::getId).containsExactly(original.getId());
        assertThat(own.getFirst().isHidden()).isTrue();
        assertThat(counterpart.getFirst().getContent()).isEqualTo("보존할 상대 메시지");
        assertThat(counterpart.getFirst().isHidden()).isFalse();
        assertThat(ChatMessageResponse.forReport(original).getContent()).isEqualTo("보존할 상대 메시지");
        assertThat(original.getImageKey()).isEqualTo("users/fixture/chat/photo.bin");
        assertThat(room.getRetractionRevision()).isZero();
        assertThat(room.getMemberUnread()).isEqualTo(1);
    }

    @Test void unauthorizedViewerAndWrongRoomCannotCreatePrivateDeletionRows() {
        var viewer = member("participant", Role.USER);
        var stranger = member("stranger", Role.USER);
        var room = room(viewer);
        var original = message(room, viewer, "본인 메시지");
        var otherRoom = room(viewer);
        assertThatThrownBy(() -> visibility.hide(stranger, room.getId(), original.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.FORBIDDEN);
        assertThatThrownBy(() -> visibility.hide(viewer, otherRoom.getId(), original.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(hidden.count()).isZero();
        assertThat(original.getContent()).isEqualTo("본인 메시지");
    }

    @Test void privateCursorIsAccountAndRoomScopedAndDoesNotBorrowPublicRetractionRevision() {
        var viewer = member("cursor", Role.USER);
        var admin = member("cursor-admin", Role.ADMIN);
        var room = room(viewer);
        var otherRoom = room(viewer);
        var first = message(room, admin, "첫 번째");
        var unrelated = message(otherRoom, admin, "다른 방");
        visibility.hide(viewer, room.getId(), first.getId());
        visibility.hide(viewer, otherRoom.getId(), unrelated.getId());
        var own = retractions.changes(viewer, room.getId(), 0, 0);
        assertThat(own.hiddenMessageIds()).containsExactly(first.getId());
        assertThat(own.nextHiddenId()).isPositive();
        assertThat(own.nextRevision()).isZero();
        assertThat(retractions.changes(viewer, room.getId(), 0, own.nextHiddenId()).hiddenMessageIds()).isEmpty();
        assertThat(retractions.changes(admin, room.getId(), 0, 0).hiddenMessageIds()).isEmpty();
        assertThatThrownBy(() -> retractions.changes(viewer, room.getId(), 0, -1)).isInstanceOf(ChatException.class);
    }

    @Test void historyKeepsHiddenIdsForPaginationAndRetractionCannotRestoreTheirContents() {
        var viewer = member("history", Role.USER);
        var admin = member("history-admin", Role.ADMIN);
        var room = room(viewer);
        var first = message(room, admin, "지운 사진");
        var second = message(room, admin, "남은 사진");
        visibility.hide(viewer, room.getId(), first.getId());
        first.retract(LocalDateTime.now(), room.nextRetractionRevision());
        messages.flush();
        var history = chats.getOlderMessages(room.getId(), second.getId() + 1, 50, viewer.getId());
        assertThat(history.getMessages()).extracting(ChatMessageResponse::getId).containsExactly(first.getId(), second.getId());
        assertThat(history.getNextBeforeId()).isEqualTo(first.getId());
        var change = retractions.changes(viewer, room.getId(), 0, 0).messages().getFirst();
        assertThat(change.isHidden()).isTrue();
        assertThat(change.getContent()).isNull();
        assertThat(change.getImageUrl()).isNull();
    }

    @Test void listPreviewUsesLastVisibleMessageOnlyForTheDeletingAccount() {
        var viewer = member("preview", Role.USER);
        var admin = member("preview-admin", Role.ADMIN);
        var room = room(viewer);
        var first = message(room, admin, "표시할 이전 메시지");
        var last = message(room, admin, "삭제할 최신 메시지");
        room.onMessageSent(SenderRole.ADMIN, last.getCreatedAt(), last.getContent());
        visibility.hide(viewer, room.getId(), last.getId());
        assertThat(chats.listMyConversations(viewer, 0).getContent().getFirst().getLastMessagePreview())
                .isEqualTo(first.getContent());
        assertThat(chats.listRoomsForAdmin(0, admin.getId()).getContent().getFirst().getLastMessagePreview())
                .isEqualTo(last.getContent());
        visibility.hide(viewer, room.getId(), first.getId());
        assertThat(chats.listMyConversations(viewer, 0).getContent().getFirst().getLastMessagePreview())
                .isEqualTo("메시지를 나에게만 삭제했어요.");
    }

    @Test void clearingSupportKeepsRoomAndEvidenceButHidesOldMessagesAndReplyTargetsOnlyForMe() {
        var viewer = member("clear-viewer", Role.USER);
        var admin = member("clear-agent", Role.ADMIN);
        var room = room(viewer);
        var other = message(room(member("clear-other", Role.USER)), admin, "다른 대화");
        var first = message(room, viewer, "첫 메시지");
        var last = message(room, admin, "사진이 있는 원문");
        room.onMessageSent(SenderRole.ADMIN, last.getCreatedAt(), last.getContent());
        visibility.hide(viewer, room.getId(), first.getId());
        var cursor = retractions.changes(viewer, room.getId(), 0, 0).nextHiddenId();

        moderation.clearMessages(viewer, room.getId(), "MEMBER");
        moderation.clearMessages(viewer, room.getId(), "MEMBER");
        em.flush();
        em.clear();

        assertThat(hidden.count()).isEqualTo(2);
        assertThat(chats.isMessageHidden(viewer.getId(), other.getId())).isFalse();
        assertThat(retractions.changes(viewer, room.getId(), 0, cursor).hiddenMessageIds()).containsExactly(last.getId());
        assertThat(retractions.changes(admin, room.getId(), 0, 0).hiddenMessageIds()).isEmpty();
        assertThat(chats.totalUnreadCount(viewer)).isZero();
        assertThat(chats.getSupportConversation(viewer).getMessages()).isEmpty();
        assertThat(chats.listMyConversations(viewer, 0).getContent()).singleElement().satisfies(summary ->
                assertThat(summary.getLastMessagePreview()).isEqualTo("메시지를 나에게만 삭제했어요."));
        assertThat(chats.getRoomAsAdmin(room.getId(), admin.getId())).extracting(ChatMessageResponse::getContent)
                .containsExactly(first.getContent(), last.getContent());
        var evidence = ChatMessageResponse.forReport(messages.findById(last.getId()).orElseThrow());
        assertThat(evidence.getContent()).isEqualTo(last.getContent());
        assertThat(evidence.getImageUrl()).isNotNull();

        var reply = chats.sendReply(admin, room.getId(), SenderRole.ADMIN, "새 답장", "reply-after-clear", last.getId());
        assertThat(reply.getReplyToMessageId()).isEqualTo(last.getId());
        assertThat(chats.getSupportConversation(viewer).getMessages()).singleElement().satisfies(item -> {
            assertThat(item.getId()).isEqualTo(reply.getId());
            assertThat(item.getReplyToMessageId()).isNull();
        });
        assertThat(chats.totalUnreadCount(viewer)).isOne();
        assertThatThrownBy(() -> chats.sendReply(viewer, room.getId(), SenderRole.MEMBER, "답장", "hidden", first.getId()))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test void clearedHistorySkipsLargeHiddenWindowsAndRetainsOnlyThePollingCursor() {
        var viewer = member("history-viewer", Role.USER);
        var admin = member("history-agent", Role.ADMIN);
        var room = room(viewer);
        for (int i = 0; i < 101; i++) {
            messages.save(ChatMessage.builder().room(room).senderRole(SenderRole.ADMIN)
                    .senderMemberId(admin.getId()).content("과거 메시지 " + i).build());
        }
        var last = message(room, admin, "이전 사진");
        moderation.clearMessages(viewer, room.getId(), "MEMBER");
        var changes = retractions.changes(viewer, room.getId(), 0, 0);
        assertThat(changes.hiddenMessageIds()).hasSize(100);
        assertThat(changes.hasMoreHidden()).isTrue();
        assertThat(retractions.changes(viewer, room.getId(), 0, changes.nextHiddenId()).hiddenMessageIds())
                .hasSize(2).contains(last.getId());
        assertThat(chats.getNewMessages(room.getId(), 0L, viewer.getId())).singleElement().satisfies(cursor -> {
            assertThat(cursor.isHidden()).isTrue();
            assertThat(cursor.getId()).isEqualTo(last.getId());
            assertThat(cursor.getContent()).isNull();
            assertThat(cursor.getImageUrl()).isNull();
        });
        assertThat(chats.getNewMessages(room.getId(), last.getId(), viewer.getId())).isEmpty();
        assertThat(chats.getSupportConversation(viewer).getMessages()).isEmpty();
        var fresh = chats.sendAsAdmin(admin, room.getId(), "새 메시지");
        assertThat(chats.getNewMessages(room.getId(), 0L, viewer.getId()))
                .extracting(ChatMessageResponse::getId).containsExactly(fresh.getId());
        var page = chats.getOlderMessages(room.getId(), fresh.getId() + 1, 10, viewer.getId());
        assertThat(page.getMessages()).extracting(ChatMessageResponse::getId).containsExactly(fresh.getId());
        assertThat(page.isHasMore()).isFalse();
        assertThat(chats.getOlderMessages(room.getId(), fresh.getId(), 10, viewer.getId()).getMessages()).isEmpty();
        assertThat(chats.getOlderMessages(room.getId(), fresh.getId(), 10, admin.getId()).getMessages()).hasSize(10);
    }

    @Test void withdrawingAccountRemovesOnlyItsVisibilityPreferences() {
        var viewer = member("withdraw", Role.USER);
        var admin = member("withdraw-admin", Role.ADMIN);
        var room = room(viewer);
        var original = message(room, viewer, "거래 원본");
        visibility.hide(viewer, room.getId(), original.getId());
        visibility.hide(admin, room.getId(), original.getId());
        visibility.withdraw(new MemberWithdrawn(viewer.getId()));
        assertThat(hidden.findHiddenMessageIds(viewer.getId(), List.of(original.getId()))).isEmpty();
        assertThat(hidden.findHiddenMessageIds(admin.getId(), List.of(original.getId()))).containsExactly(original.getId());
        assertThat(messages.findById(original.getId()).orElseThrow().getContent()).isEqualTo("거래 원본");
    }

    private Member member(String label, Role role) {
        return members.save(Member.builder().name(label).email(label + "@example.invalid").role(role).build());
    }
    private ChatRoom room(Member viewer) { return rooms.save(ChatRoom.builder().member(viewer).build()); }
    private ChatMessage message(ChatRoom room, Member sender, String content) {
        return messages.saveAndFlush(ChatMessage.builder().room(room).senderMemberId(sender.getId())
                .senderRole(sender.getRole() == Role.ADMIN ? SenderRole.ADMIN : SenderRole.MEMBER)
                .content(content).imageKey("users/fixture/chat/photo.bin").imageWidth(100).imageHeight(80).build());
    }
}
