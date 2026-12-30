package kr.it.reserve.chat;

import jakarta.persistence.EntityManager;
import kr.it.reserve.chat.entity.ChatRoom;
import kr.it.reserve.chat.search.ChatSearchService;
import kr.it.reserve.chat.service.ChatModerationService;
import kr.it.reserve.chat.service.ChatReportAuditService;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.feed.FeedException;
import kr.it.reserve.feed.FeedInteractionPolicy;
import kr.it.reserve.feed.FeedPolicy;
import kr.it.reserve.feed.dto.FeedDto.Profile;
import kr.it.reserve.feed.dto.FeedDto.ProfileRequest;
import kr.it.reserve.feed.entity.FeedProfile.Visibility;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.feed.service.ProfileFavorites;
import kr.it.reserve.feed.service.ProfileReviewReader;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MemberStatus;
import kr.it.reserve.member.entity.Role;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DataJpaTest(showSql = false, properties = {"spring.datasource.driver-class-name=org.h2.Driver", "reserve.profile.activity-controls-enabled=true"})
@Import({kr.it.reserve.file.service.UploadTransactions.class, ChatService.class, ChatModerationService.class, ChatSearchService.class, FeedService.class, ProfileFavorites.class})
class DirectChatAccessTest {
    @Autowired EntityManager em;
    @Autowired ChatService chats;
    @Autowired ChatModerationService moderation;
    @Autowired ChatSearchService search;
    @Autowired FeedService profiles;
    @Autowired ProfileFavorites favorites;
    @MockitoBean FeedInteractionPolicy interactions;
    @MockitoBean FeedPolicy feedPolicy;
    @MockitoBean ProfileReviewReader profileReviews;
    @MockitoBean kr.it.reserve.chat.service.ChatIntroService intro;
    @MockitoBean FileStorageService storage;
    @MockitoBean FileDeletionOutboxService fileDeletions;
    @MockitoBean ChatReportAuditService reportAudit;

    @Test void requiresOptInAndVisibleProfileEvenAfterOpeningAnEmptyRoom() {
        Member viewer = member("synthetic-requester", Role.USER);
        Member recipient = member("synthetic-recipient", Role.USER);
        Profile target = profile(recipient, "합성 대상", Visibility.PUBLIC, null);
        assertThat(target.acceptsDirectMessages()).isFalse();
        assertThat(profiles.publicProfile(target.publicId(), viewer.getId()).canMessage()).isNull();
        assertThatThrownBy(() -> chats.openDirectConversation(viewer, target.publicId())).isInstanceOf(FeedException.class);

        profile(recipient, "합성 대상", Visibility.PRIVATE, true);
        assertThatThrownBy(() -> chats.openDirectConversation(viewer, target.publicId())).isInstanceOf(FeedException.class);
        profile(recipient, "합성 대상", Visibility.PUBLIC, true);
        assertThat(profiles.publicProfile(target.publicId()).canMessage()).isNull();
        var author = profiles.publicProfile(target.publicId(), viewer.getId());
        assertThat(author.canMessage()).isTrue();
        assertThat(author.acceptsDirectMessages()).isNull();
        assertThatThrownBy(() -> chats.openDirectConversation(recipient, target.publicId())).isInstanceOf(ChatException.class);
        var opened = chats.openDirectConversation(viewer, target.publicId());
        assertThat(opened.isCanSend()).isTrue();
        assertThat(chats.listMyConversations(recipient, 0)).isEmpty();

        profile(recipient, "합성 대상", Visibility.PUBLIC, false);
        assertThat(chats.readDirectConversation(viewer, opened.getRoomId()).isCanSend()).isFalse();
        assertThatThrownBy(() -> chats.sendDirect(viewer, opened.getRoomId(), "첫 메시지", "first"))
                .isInstanceOf(FeedException.class);
    }

    @Test void protectedRecipientCannotAdvertiseOrStartANewConversation() {
        Member viewer = member("synthetic-viewer", Role.USER);
        Member recipient = member("synthetic-protected", Role.USER);
        String id = profile(recipient, "보호 대상", Visibility.PUBLIC, true).publicId();
        recipient.setAccountRecoveryLink("fixture", LocalDateTime.now().plusMinutes(10));
        em.flush();
        assertThat(profiles.publicProfile(id, viewer.getId()).canMessage()).isNull();
        assertThat(profiles.canStartDirectMessage(recipient.getId(), viewer.getId())).isFalse();
        assertThatThrownBy(() -> chats.openDirectConversation(viewer, id)).isInstanceOf(ChatException.class);
    }

    @Test void bothParticipantsShareOneRoomAndKeepSeparateAccessAndUnreadState() {
        Member first = member("synthetic-first", Role.USER);
        Member second = member("synthetic-second", Role.USER);
        Member admin = member("synthetic-admin", Role.ADMIN);
        Profile firstProfile = profile(first, "공개 이름 하나", Visibility.MEMBERS, true);
        Profile secondProfile = profile(second, "공개 이름 둘", Visibility.PUBLIC, true);
        Long room = chats.openDirectConversation(second, firstProfile.publicId()).getRoomId();
        assertThat(chats.openDirectConversation(first, secondProfile.publicId()).getRoomId()).isEqualTo(room);

        var sent = chats.sendDirect(first, room, "합성 개인 대화", "message-1");
        assertThat(chats.sendDirect(first, room, "합성 개인 대화", "message-1").getId()).isEqualTo(sent.getId());
        assertThat(chats.totalUnreadCount(second)).isEqualTo(1);
        assertThat(chats.listMyConversations(second, 0).getContent()).singleElement().satisfies(row -> {
            assertThat(row.getType()).isEqualTo(ChatRoom.RoomType.DIRECT.name());
            assertThat(row.getCounterpartName()).isEqualTo(firstProfile.nickname());
            assertThat(row.getUnread()).isEqualTo(1);
        });
        assertThat(search.search(second, "합성 개인 대화", "messages", 0).messages()).singleElement()
                .satisfies(hit -> assertThat(hit.kind()).isEqualTo("direct"));
        assertThat(search.search(admin, "합성 개인 대화", "messages", 0).messages()).isEmpty();
        assertThatThrownBy(() -> chats.readDirectConversation(admin, room)).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> chats.sendDirect(admin, room, "관리자", "intrusion")).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> moderation.setBlocked(admin, room, "OWNER", true)).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> chats.markReadAsParticipant(room, second, "MEMBER")).isInstanceOf(ChatException.class);

        var thread = chats.readDirectConversation(second, room);
        assertThat(thread.getViewerRole()).isEqualTo("OWNER");
        assertThat(thread.getCounterpartPublicProfileId()).isEqualTo(firstProfile.publicId());
        assertThat(thread.getMessages()).hasSize(1);
        assertThat(chats.totalUnreadCount(second)).isZero();
        profile(first, "공개 이름 하나", Visibility.PRIVATE, false);
        assertThat(chats.readDirectConversation(second, room).getCounterpartName()).isEqualTo("회원");
        chats.sendDirect(second, room, "같은 방 답장", "message-2");
        assertThat(chats.totalUnreadCount(first)).isEqualTo(1);
        moderation.setBlocked(second, room, "OWNER", true);
        assertThatThrownBy(() -> chats.sendDirect(first, room, "차단 뒤 전송", "message-3"))
                .isInstanceOf(ChatException.class);
    }

    @Test void leavingRemovesOnlyMyRoomUntilTheNextMessageAndNeverRestoresOldSearchHits() {
        var first = member("leave-first", Role.USER);
        var second = member("leave-second", Role.USER);
        var stranger = member("leave-stranger", Role.ADMIN);
        profile(first, "대화 상대", Visibility.PUBLIC, true);
        var target = profile(second, "참여자", Visibility.PUBLIC, true);
        var room = chats.openDirectConversation(first, target.publicId()).getRoomId();
        chats.sendDirect(second, room, "이전대화 첫 번째", "prior-first");
        chats.sendDirect(first, room, "이전대화 두 번째", "prior-second");
        assertThatThrownBy(() -> moderation.clearMessages(stranger, room, "OWNER")).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> moderation.leave(first, room, "OWNER")).isInstanceOf(ChatException.class);
        assertThat(chats.totalUnreadCount(second)).isOne();

        moderation.leave(second, room, "OWNER");
        moderation.leave(second, room, "OWNER");
        em.flush();
        em.clear();
        assertThat(chats.totalUnreadCount(second)).isZero();
        assertThat(chats.listMyConversations(second, 0)).isEmpty();
        assertThat(chats.listMyConversations(second, 0, true)).isEmpty();
        assertThat(chats.listMyConversations(first, 0)).hasSize(1);
        assertThat(chats.readDirectConversation(second, room).getMessages()).isEmpty();
        assertThat(chats.listMyConversations(second, 0)).isEmpty();

        var sent = chats.sendDirect(first, room, "다시 도착", "after-leave");
        assertThat(chats.listMyConversations(second, 0).getContent()).singleElement().satisfies(summary -> {
            assertThat(summary.getLastMessagePreview()).isEqualTo(sent.getContent());
            assertThat(summary.getUnread()).isOne();
        });
        assertThat(chats.readDirectConversation(second, room).getMessages()).singleElement()
                .satisfies(item -> assertThat(item.getId()).isEqualTo(sent.getId()));
        assertThat(chats.readDirectConversation(first, room).getMessages()).hasSize(3);
        assertThat(search.search(second, "이전대화", "messages", 0).messages()).isEmpty();
        assertThat(search.search(first, "이전대화", "messages", 0).messages()).hasSize(2);
        assertThat(search.search(second, "다시 도착", "messages", 0).messages()).hasSize(1);
    }

    @Test void profileFavoritesAreIdempotentAndRespectVisibilityOnEveryRead() {
        var viewer = member("fixture-viewer", Role.USER);
        var other = member("fixture-other", Role.USER);
        var recipient = member("fixture-author", Role.USER);
        String target = profile(recipient, "시험 작성자", Visibility.MEMBERS, true).publicId();
        assertThat(favorites.saved(viewer.getId(), target)).isFalse();
        assertThat(favorites.set(viewer.getId(), target, true)).isTrue();
        assertThat(favorites.set(viewer.getId(), target, true)).isTrue();
        assertThat(favorites.set(other.getId(), target, true)).isTrue();
        profiles.updateProfile(recipient.getId(), new ProfileRequest("시험 작성자", "", true, null, Visibility.MEMBERS, false,
                new kr.it.reserve.feed.entity.FeedProfile.ActivityVisibility(null, null, null, Visibility.PRIVATE)));
        em.flush();
        em.clear();
        assertThat(favorites.list(viewer.getId(), 0, 20).getContent()).extracting(Profile::publicId).containsExactly(target);
        assertThatThrownBy(() -> favorites.set(recipient.getId(), target, true)).isInstanceOf(FeedException.class);
        profile(recipient, "시험 작성자", Visibility.PRIVATE, false);
        assertThat(favorites.list(viewer.getId(), 0, 20)).isEmpty();
        assertThatThrownBy(() -> favorites.saved(other.getId(), target)).isInstanceOf(FeedException.class);
        assertThat(favorites.set(viewer.getId(), target, false)).isFalse();
        assertThat(favorites.set(viewer.getId(), target, false)).isFalse();
        profile(recipient, "시험 작성자", Visibility.PUBLIC, false);
        assertThat(favorites.saved(viewer.getId(), target)).isFalse();
        assertThat(favorites.saved(other.getId(), target)).isTrue();
    }

    private Member member(String name, Role role) {
        Member member = Member.builder().name(name).email(UUID.randomUUID() + "@example.invalid").password("fixture-password")
                .role(role).status(MemberStatus.ACTIVE).termsAgreed(true).build();
        em.persist(member);
        return member;
    }

    private Profile profile(Member member, String nickname, Visibility visibility, Boolean accepts) {
        return profiles.updateProfile(member.getId(), new ProfileRequest(nickname, "", true, null, visibility, false, null, accepts));
    }
}
