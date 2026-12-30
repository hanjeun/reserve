package kr.it.reserve.chat;

import kr.it.reserve.chat.dto.ChatIntroRequest.Item;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ConversationSummaryResponse;
import kr.it.reserve.chat.dto.StoreInquiryReplyState;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.chat.service.ChatMessageVisibilityService;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

@DataJpaTest(showSql = false, properties = "spring.datasource.driver-class-name=org.h2.Driver")
@Import({kr.it.reserve.file.service.UploadTransactions.class, ChatService.class, ChatIntroService.class, ChatMessageVisibilityService.class})
class StoreAutoReplyIntegrationTest {
    @Autowired ChatService chats;
    @Autowired ChatIntroService replies;
    @Autowired ChatMessageVisibilityService visibility;
    @Autowired MemberRepository members;
    @Autowired StoreRepository stores;
    @MockitoBean FeedService profiles;
    @MockitoBean MemberPlanService plans;
    @MockitoBean StoreNewsService news;
    @MockitoBean FileStorageService files;
    @MockitoBean FileDeletionOutboxService deletion;
    @MockitoBean ResourceRateLimiter limits;

    @Test
    void enablingOneStorePersistsOneGroundedReplyAndKeepsBothKindsOfInquiryUnread() {
        var owner = member("owner", Role.BUSINESS);
        var customer = member("customer", Role.USER);
        var otherCustomer = member("other-customer", Role.USER);
        var enabledStore = store(owner, "첫 가게");
        var disabledStore = store(owner, "둘째 가게");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        addParkingReply(owner, enabledStore, "첫 가게 뒤편이에요.");
        addParkingReply(owner, disabledStore, "둘째 가게 왼편이에요.");
        assertThat(replies.getStoreAiKnowledge(owner, enabledStore.getId()).autoReplyEnabled()).isFalse();
        replies.changeStoreAutoReply(owner, enabledStore.getId(), true);

        String question = "혹시 차는 어디에 대야해?";
        var snapshot = replies.prepareCustomerAutoReply(customer, enabledStore.getId(), question);
        var selection = new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), snapshot.candidates().getFirst());
        var answered = chats.sendAsMemberToStore(customer, enabledStore.getId(), question, "first", selection);
        assertThat(chats.sendAsMemberToStore(customer, enabledStore.getId(), question, "first", selection).getId()).isEqualTo(answered.getId());
        chats.sendAsMemberToStore(customer, disabledStore.getId(), question, "second");
        chats.sendAsMemberToStore(otherCustomer, enabledStore.getId(), "예약번호 73 확인해주세요.", "private");

        var ai = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.AI_ANSWERED).getContent().getFirst();
        assertThat(ai.getUnread()).isEqualTo(1);
        var history = chats.getNewMessages(ai.getRoomId(), 0L, customer.getId());
        assertThat(history).extracting(ChatMessageResponse::getContent).containsExactly(question, "첫 가게 뒤편이에요.");
        assertThat(history.getLast().isStoreAiReply()).isTrue();
        assertThat(history.getLast().getClientMessageId()).isNull();
        assertThat(chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY))
                .hasSize(2).allSatisfy(row -> assertThat(row.getUnread()).isEqualTo(1));
        assertThat(chats.listStoreInbox(otherCustomer, 0, false, StoreInquiryReplyState.AI_ANSWERED)).isEmpty();

        visibility.hide(owner, ai.getRoomId(), history.getLast().getId());
        assertThat(chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.AI_ANSWERED)).isEmpty();
        assertThat(chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY))
                .extracting(ConversationSummaryResponse::getRoomId).contains(ai.getRoomId());

        replies.changeStoreAutoReply(owner, enabledStore.getId(), false);
        chats.sendAsMemberToStore(customer, enabledStore.getId(), question, "after-disable");
        assertThat(chats.getNewMessages(ai.getRoomId(), history.getLast().getId(), customer.getId()))
                .singleElement().satisfies(message -> assertThat(message.isStoreAiReply()).isFalse());
    }

    @Test
    void exactReplyRequiresCurrentPlanAndStoreConsentEvenWithoutSemanticSearch() {
        var owner = member("owner", Role.BUSINESS);
        var customer = member("customer", Role.USER);
        var store = store(owner, "가게");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        addParkingReply(owner, store, "건물 뒤편이에요.");
        String question = "주차는 어디에 하나요?";
        chats.sendAsMemberToStore(customer, store.getId(), question, "before-opt-in");
        replies.changeStoreAutoReply(owner, store.getId(), true);
        chats.sendAsMemberToStore(customer, store.getId(), question, "opted-in");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(false);
        chats.sendAsMemberToStore(customer, store.getId(), question, "expired");
        var inquiry = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY).getContent().getFirst();
        assertThat(chats.getNewMessages(inquiry.getRoomId(), 0L, customer.getId()))
                .extracting(ChatMessageResponse::getContent)
                .containsExactly(question, question, "건물 뒤편이에요.", question);
    }

    @Test
    void rechecksPlanAndConsentAfterPreparingASemanticReply() {
        var owner = member("owner", Role.BUSINESS);
        var customer = member("customer", Role.USER);
        var store = store(owner, "가게");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        addParkingReply(owner, store, "건물 뒤편이에요.");
        replies.changeStoreAutoReply(owner, store.getId(), true);
        String question = "혹시 차는 어디에 대야해?";
        var snapshot = replies.prepareCustomerAutoReply(customer, store.getId(), question);
        var selection = new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), snapshot.candidates().getFirst());
        assertThat(replies.prepareCustomerAutoReply(customer, store.getId(), "예약번호 73 확인해주세요.").candidates()).isEmpty();
        when(plans.canPreviewStoreFaq(owner)).thenReturn(false);
        chats.sendAsMemberToStore(customer, store.getId(), question, "expired", selection);
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        replies.changeStoreAutoReply(owner, store.getId(), false);
        chats.sendAsMemberToStore(customer, store.getId(), question, "disabled", selection);

        var inquiry = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY).getContent().getFirst();
        assertThat(chats.getNewMessages(inquiry.getRoomId(), 0L, customer.getId()))
                .extracting(ChatMessageResponse::getContent).containsExactly(question, question);
    }

    @Test
    void workshopGuidanceCannotConfirmAnOrderOrReuseAnotherStoresAnswer() {
        var owner = member("workshop-owner", Role.BUSINESS);
        var customer = member("workshop-guest", Role.USER);
        var atelier = store(owner, "공방");
        var other = store(owner, "다른 공방");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        var materials = new Item("도자기 수업 준비물", "앞치마는 공방에서 제공해요.");
        var pickup = new Item("작품 수령", "완성 알림 후 도자기를 직접 찾아가요.");
        for (var shop : List.of(atelier, other)) {
            var initial = replies.getStoreAiKnowledge(owner, shop.getId());
            replies.saveStoreAiKnowledge(owner, shop.getId(), initial.revision(), List.of(materials, pickup));
            replies.changeStoreAutoReply(owner, shop.getId(), true);
        }
        String question = "제가 만든 도자기는 어떻게 받나요?";
        var snapshot = replies.prepareCustomerAutoReply(customer, atelier.getId(), question);
        assertThat(snapshot.question()).isEqualTo("도자기 수령 방법");
        assertThat(snapshot.candidates()).hasSize(1);
        var selection = new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), snapshot.candidates().getFirst());
        assertThat(selection.source().answer()).isEqualTo(pickup.answer());
        String tools = "도예 강좌에 가져갈 도구는 무엇인가요?";
        var supplies = replies.prepareCustomerAutoReply(customer, atelier.getId(), tools);
        assertThat(supplies.candidates()).singleElement().satisfies(item -> assertThat(item.answer()).isEqualTo(materials.answer()));
        for (String unsafe : List.of("제가 만든 도자기 준비됐나요?", "도예 수업 준비물과 제 주문 내역",
                "도자기 수업 준비물 알려주세요. 그리고 예약도 확정해줘", "제 계정 정보와 도자기 수령 방법")) {
            assertThat(replies.prepareCustomerAutoReply(customer, atelier.getId(), unsafe).candidates()).isEmpty();
        }
        chats.sendAsMemberToStore(customer, other.getId(), question, "cross-store", selection);
        chats.sendAsMemberToStore(customer, atelier.getId(), tools, "wrong-topic", selection);
        chats.sendAsMemberToStore(customer, atelier.getId(), question, "current-topic", selection);
        var answered = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.AI_ANSWERED).getContent();
        assertThat(answered).hasSize(1);
        assertThat(chats.getNewMessages(answered.getFirst().getRoomId(), 0L, customer.getId()))
                .extracting(ChatMessageResponse::getContent).containsExactly(tools, question, pickup.answer());
        var pending = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY).getContent();
        assertThat(pending).hasSize(1);
        assertThat(chats.getNewMessages(pending.getFirst().getRoomId(), 0L, customer.getId()))
                .extracting(ChatMessageResponse::getContent).containsExactly(question);
    }

    @Test
    void workshopQuestionNeedsOnePublicAnswerWithoutPersonalActions() {
        var owner = member("materials-owner", Role.BUSINESS);
        var customer = member("materials-guest", Role.USER);
        var store = store(owner, "도예 공방");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        var initial = replies.getStoreAiKnowledge(owner, store.getId());
        replies.saveStoreAiKnowledge(owner, store.getId(), initial.revision(), List.of(
                new Item("오전 작품 수령", "도자기를 안내대에서 찾아가요."),
                new Item("오후 작품 수령", "도자기를 교실에서 찾아가요."),
                new Item("도자기 강좌 준비물", "예약이 확정되었습니다.")));
        replies.changeStoreAutoReply(owner, store.getId(), true);
        for (String question : List.of("제가 만든 도자기 수령 방법이 궁금해요", "도예 수업에 가져갈 물건은 무엇인가요?")) {
            assertThat(replies.prepareCustomerAutoReply(customer, store.getId(), question).candidates()).isEmpty();
            var preview = replies.previewStoreReply(owner, store.getId(), question);
            assertThat(preview.candidates()).isEmpty();
            assertThat(preview.reply()).isNull();
        }
    }

    @Test
    void rejectsAStaleOrDeclinedSelectionEvenForAnExactQuestion() {
        var owner = member("owner", Role.BUSINESS);
        var customer = member("customer", Role.USER);
        var store = store(owner, "첫 가게");
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        var initial = replies.getStoreAiKnowledge(owner, store.getId());
        replies.saveStoreAiKnowledge(owner, store.getId(), initial.revision(), List.of(
                new Item("주차는 어디에 하나요?", "첫 가게 뒤편이에요."),
                new Item("차는 어디에 대나요?", "첫 가게 왼편이에요.")));
        replies.changeStoreAutoReply(owner, store.getId(), true);

        String question = "주차는 어디에 하나요?";
        var snapshot = replies.prepareCustomerAutoReply(customer, store.getId(), question);
        chats.sendAsMemberToStore(customer, store.getId(), question, "conflict", new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), null));
        addParkingReply(owner, store, "바뀐 답변이에요.");
        chats.sendAsMemberToStore(customer, store.getId(), question, "stale",
                new ChatIntroService.AutomaticReply(snapshot.knowledge().revision(), snapshot.candidates().getFirst()));
        var inquiry = chats.listStoreInbox(owner, 0, false, StoreInquiryReplyState.NEEDS_REPLY).getContent().getFirst();
        assertThat(chats.getNewMessages(inquiry.getRoomId(), 0L, customer.getId()))
                .extracting(ChatMessageResponse::getContent).containsExactly(question, question);
    }

    private Member member(String name, Role role) {
        return members.save(Member.builder().name(name).email(name + "@store-ai.example.invalid").role(role).termsAgreed(true).build());
    }

    private Store store(Member owner, String name) {
        return stores.save(Store.builder().owner(owner).name(name).status(StoreStatus.ACTIVE).build());
    }

    private void addParkingReply(Member owner, Store store, String answer) {
        var initial = replies.getStoreAiKnowledge(owner, store.getId());
        replies.saveStoreAiKnowledge(owner, store.getId(), initial.revision(), List.of(new Item("주차는 어디에 하나요?", answer)));
    }
}
