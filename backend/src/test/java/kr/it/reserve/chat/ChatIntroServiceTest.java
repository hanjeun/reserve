package kr.it.reserve.chat;

import kr.it.reserve.chat.service.StoreReplyMatcher;
import kr.it.reserve.chat.controller.ChatIntroController;
import kr.it.reserve.chat.dto.ChatIntroRequest;
import kr.it.reserve.chat.dto.ChatIntroResponse;
import kr.it.reserve.chat.dto.StoreAiKnowledge;
import kr.it.reserve.chat.entity.ChatIntro;
import kr.it.reserve.chat.entity.ChatIntroItem;
import kr.it.reserve.chat.repository.ChatIntroRepository;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.RedisResourceRateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.http.HttpStatus;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

@ExtendWith(MockitoExtension.class)
class ChatIntroServiceTest {

    @Mock ChatIntroRepository introRepository;
    @Mock StoreRepository storeRepository;
    @Mock kr.it.reserve.file.service.FileStorageService fileStorageService;
    @Mock kr.it.reserve.file.service.FileDeletionOutboxService fileDeletionOutboxService;
    @Mock kr.it.reserve.feed.news.service.StoreNewsService storeNewsService;
    @Mock kr.it.reserve.member.service.MemberPlanService memberPlans;
    @Mock ResourceRateLimiter resourceLimits;
    @InjectMocks ChatIntroService introService;

    @Test
    void personalRegistrationCannotConfigureBusinessReplies() {
        Member owner = business(8L);
        Store store = Store.builder().id(31L).owner(owner).personalRegistration(true).status(StoreStatus.ACTIVE).build();
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store));

        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, request(1))).isInstanceOf(ChatException.class)
                .extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
        verifyNoInteractions(introRepository);
    }

    @Test
    void personalSpaceRejectsAiSettingsBeforeReadingKnowledgeOrConsumingQuota() {
        var owner = business(8L);
        Store space = Store.builder().id(31L).owner(owner).personalRegistration(true).status(StoreStatus.ACTIVE).build();
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(space));
        when(storeRepository.findByIdForUpdate(31L)).thenReturn(Optional.of(space));

        assertThatThrownBy(() -> introService.getStoreAiKnowledge(owner, 31L))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> introService.changeStoreAutoReply(owner, 31L, true))
                .isInstanceOf(ChatException.class).extracting("status").isEqualTo(HttpStatus.NOT_FOUND);
        verifyNoInteractions(introRepository, resourceLimits);
    }

    @Test
    void supportFallsBackToTheFourDefaultQuestionsWithAnswers() {
        when(introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)).thenReturn(Optional.empty());

        ChatIntroResponse intro = introService.getSupportIntro();

        assertThat(intro.configured()).isFalse();
        assertThat(intro.items()).extracting(ChatIntroResponse.Item::question)
                .containsExactly("예약을 확인하고 싶어요", "예약 변경·취소가 궁금해요", "가게 등록·이용 문의", "기타 문의");
        assertThat(intro.items()).allSatisfy(item -> assertThat(item.answer()).isNotBlank());
    }

    @Test
    void proPreviewReturnsStoredEvidenceAndAbstainsOnMultipleOrNoMatches() {
        Member owner = business(8L);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        ChatIntro intro = ChatIntro.forStore(31L);
        intro.replace(null, null, null, null, List.of(new ChatIntroItem("주차 되나요?", "건물 뒤편에 2대 가능해요."),
                new ChatIntroItem("반려동물 동반", "소형견만 가능해요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.of(intro));
        when(introRepository.findByScopeKey("STORE_AI:31")).thenReturn(Optional.empty());

        assertThat(introService.previewStoreReply(owner, 31L, "차로 가는데 주차할 수 있나요?").reply())
                .isEqualTo(new ChatIntroResponse.ReplySource("주차 되나요?", "건물 뒤편에 2대 가능해요.", "/business?tab=chat-intro&chatIntroStore=31"));
        assertThat(introService.previewStoreReply(owner, 31L, "반려동물 동반").reply().answer()).isEqualTo("소형견만 가능해요.");
        assertThat(introService.previewStoreReply(owner, 31L, "주차와 반려동물 동반 되나요?").reply()).isNull();
        assertThat(introService.previewStoreReply(owner, 31L, "영업시간이 어떻게 되나요?").reply()).isNull();
        verify(introRepository, never()).save(any());
    }

    @Test
    void storeIntroAndAiKnowledgeRequireTheSameEvidenceForAddedConditions() {
        Member owner = business(8L);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        for (var intro : List.of(ChatIntro.forStore(31L), ChatIntro.forStoreAi(31L))) {
            intro.replace(null, null, null, null, List.of(
                    new ChatIntroItem("주차", "건물 뒤 공영 주차장을 이용해요."),
                    new ChatIntroItem("대여", "요가 매트를 무료로 빌릴 수 있어요."),
                    new ChatIntroItem("짐 보관", "안내 창구에서 맡아드려요.")), owner.getId());
            when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.empty());
            when(introRepository.findByScopeKey("STORE_AI:31")).thenReturn(Optional.empty());
            when(introRepository.findByScopeKey(intro.getScopeKey())).thenReturn(Optional.of(intro));
            for (String question : List.of("주차비가 얼마예요?", "주차할 때 충전도 가능한가요?",
                    "주차는 무료예요?", "주차 시간이 몇 시간인가요?", "수건 대여도 되나요?",
                    "주차와 짐 보관도 가능한가요?", "주차와 반려동물 동반 가능한가요?",
                    "짐 보관은 일요일에도 되나요?", "짐 보관은 몇 시까지인가요?")) {
                var preview = introService.previewStoreReply(owner, 31L, question);
                assertThat(preview.reply()).as(question).isNull();
                assertThat(preview.candidates()).as(question).isEmpty();
            }
            assertThat(introService.previewStoreReply(owner, 31L, "주차는 어디에 하나요?").reply().answer()).contains("공영");
            assertThat(introService.previewStoreReply(owner, 31L, "요가 매트 대여 비용은요?").reply().answer()).contains("무료");
        }
    }

    @Test
    void durationAndFeeQuestionsRequireDifferentPublishedEvidence() {
        Member owner = business(8L);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        var intro = ChatIntro.forStoreAi(31L);
        intro.replace(null, null, null, null, List.of(
                new ChatIntroItem("수업 시간", "수업 시간은 두 시간이에요."),
                new ChatIntroItem("영업 시간", "평일 오전 10시부터 오후 7시까지 영업해요."),
                new ChatIntroItem("주차", "주차 요금은 1,500원이에요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE_AI:31")).thenReturn(Optional.of(intro));
        assertThat(introService.previewStoreReply(owner, 31L, "수업 시간은 얼마나 되나요?").reply().answer()).contains("두 시간");
        assertThat(introService.previewStoreReply(owner, 31L, "주차료가 얼마예요?").reply().answer()).contains("1,500원");
        assertThat(introService.previewStoreReply(owner, 31L, "영업 시간은 몇 시부터인가요?").reply().answer()).contains("10시");
        assertThat(introService.previewStoreReply(owner, 31L, "주차는 얼마나 오래 되나요?").reply()).isNull();
        assertThat(introService.previewStoreReply(owner, 31L, "영업 시간은 토요일에 몇 시부터인가요?").reply()).isNull();
    }

    @Test
    void storeAiKeepsOppositeAnswersSeparateEvenWhenTheSameMemberOwnsBothStores() {
        Member owner = business(8L);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        when(storeRepository.findById(32L)).thenReturn(Optional.of(store(32L, owner)));
        var first = ChatIntro.forStoreAi(31L);
        var second = ChatIntro.forStoreAi(32L);
        first.replace(null, null, null, null, List.of(new ChatIntroItem("주차", "주차 2시간 무료예요.")), owner.getId());
        second.replace(null, null, null, null, List.of(new ChatIntroItem("주차", "주차 공간이 없어요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE_AI:31")).thenReturn(Optional.of(first));
        when(introRepository.findByScopeKey("STORE_AI:32")).thenReturn(Optional.of(second));
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.empty());
        when(introRepository.findByScopeKey("STORE:32")).thenReturn(Optional.empty());

        assertThat(introService.previewStoreReply(owner, 31L, "주차2시간 무료인가요?").reply().answer()).isEqualTo("주차 2시간 무료예요.");
        assertThat(introService.previewStoreReply(owner, 32L, "주차").reply().answer()).isEqualTo("주차 공간이 없어요.");
        assertThat(introService.previewStoreReply(owner, 32L, "주차2시간 무료인가요?").reply()).isNull();
        assertThat(introService.previewStoreReply(owner, 31L, "예약번호 73 주차 되나요?").candidates()).isEmpty();
        assertThat(introService.getStoreIntro(31L).items()).isEmpty();
    }

    @Test
    void savingKnowledgePreservesTheChatIntroAndRejectsAnOutdatedEditor() {
        Member owner = business(8L);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        Store store = store(31L, owner);
        when(storeRepository.findByIdForUpdate(31L)).thenReturn(Optional.of(store));
        var items = List.of(new ChatIntroRequest.Item(" 주차 ", " 2시간 무료예요. "));
        var initial = StoreAiKnowledge.of(31L, List.of()).revision();
        var current = new java.util.concurrent.atomic.AtomicReference<ChatIntro>();
        when(introRepository.findByScopeKey("STORE_AI:31")).thenAnswer(call -> Optional.ofNullable(current.get()));
        when(introRepository.save(any(ChatIntro.class))).thenAnswer(call -> {
            ChatIntro intro = call.getArgument(0);
            current.set(intro);
            return intro;
        });

        var saved = introService.saveStoreAiKnowledge(owner, 31L, initial, items);
        assertThat(saved.items()).containsExactly(new ChatIntroResponse.Item("주차", "2시간 무료예요."));
        assertThat(saved.revision()).isNotEqualTo(initial);
        assertThat(introService.saveStoreAiKnowledge(owner, 31L, initial, items)).isEqualTo(saved);
        assertThatThrownBy(() -> introService.saveStoreAiKnowledge(owner, 31L, initial, List.of()))
                .isInstanceOfSatisfying(ChatException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(introService.saveStoreAiKnowledge(owner, 31L, saved.revision(), List.of()).items()).isEmpty();
        verify(introRepository, never()).findByScopeKey("STORE:31");
    }

    @Test
    void localOwnerCanSaveAndPreviewThroughTheHttpControllerWhenRedisIsUnavailable() throws Exception {
        var owner = business(8L);
        var store = store(31L, owner);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findByIdForUpdate(31L)).thenReturn(Optional.of(store));
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store));
        var current = new java.util.concurrent.atomic.AtomicReference<ChatIntro>();
        when(introRepository.findByScopeKey("STORE_AI:31")).thenAnswer(call -> Optional.ofNullable(current.get()));
        when(introRepository.save(any(ChatIntro.class))).thenAnswer(call -> {
            ChatIntro saved = call.getArgument(0);
            current.set(saved);
            return saved;
        });
        var beans = new StaticListableBeanFactory();
        var environment = new MockEnvironment().withProperty("reserve.redis.enabled", "true");
        environment.setActiveProfiles("local");
        var limits = new ResourceRateLimiter(beans.getBeanProvider(RedisResourceRateLimiter.class), "synthetic-test-key",
                new RateLimiter(), environment);
        var service = new ChatIntroService(introRepository, storeRepository, fileStorageService,
                fileDeletionOutboxService, storeNewsService, memberPlans, limits);
        var mvc = standaloneSetup(new ChatIntroController(service, beans.getBeanProvider(StoreReplyMatcher.class))).build();
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(owner, null, List.of()));
        try {
            mvc.perform(put("/api/chat/intro/stores/31/ai-knowledge").contentType("application/json").content("""
                    {"revision":"%s","items":[{"question":"주차는 어디에 하나요?","answer":"건물 뒤편에 주차해요."}]}
                    """.formatted(StoreAiKnowledge.of(31L, List.of()).revision())))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].answer").value("건물 뒤편에 주차해요."));
            mvc.perform(post("/api/chat/intro/stores/31/ai-preview").contentType("application/json")
                    .content("{\"question\":\"주차는 어디에 하나요?\"}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.answer").value("건물 뒤편에 주차해요."));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void otherOwnersCannotReadOrSaveKnowledgeAndNoRateBudgetIsUsed() {
        Member other = business(9L);
        Store target = store(31L, business(8L));
        when(memberPlans.canPreviewStoreFaq(other)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(target));
        when(storeRepository.findByIdForUpdate(31L)).thenReturn(Optional.of(target));

        assertThatThrownBy(() -> introService.getStoreAiKnowledge(other, 31L))
                .isInstanceOfSatisfying(ChatException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> introService.saveStoreAiKnowledge(other, 31L, "old", List.of()))
                .isInstanceOfSatisfying(ChatException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        verifyNoInteractions(introRepository, resourceLimits);
    }

    @Test
    void semanticEvidenceIsRejectedWhenRemovedOrFromOutsideTheAuthorizedSnapshot() {
        Member owner = business(8L);
        when(memberPlans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        var intro = ChatIntro.forStoreAi(31L);
        intro.replace(null, null, null, null, List.of(new ChatIntroItem("반려견 동반", "작은 강아지는 함께 입장할 수 있어요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE_AI:31")).thenReturn(Optional.of(intro));

        var preview = introService.previewStoreReply(owner, 31L, "강아지 같이 갈 수 있나요?");
        var known = preview.candidates().getFirst();
        assertThat(introService.confirmSemanticReply(owner, 31L, preview, known)).isEqualTo(known);
        assertThat(introService.confirmSemanticReply(owner, 31L, preview,
                new ChatIntroResponse.ReplySource("반려견 동반", "다른 가게 답변", null))).isNull();
        intro.replace(null, null, null, null, List.of(), owner.getId());
        assertThat(introService.confirmSemanticReply(owner, 31L, preview, known)).isNull();
    }

    @Test
    void inboxDraftUsesOnlyTheSelectedStoresExactPublishedFaq() {
        Member owner = business(8L);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        ChatIntro intro = ChatIntro.forStore(31L);
        intro.replace(null, null, null, null, List.of(new ChatIntroItem("주차 되나요?", "건물 뒤 주차장을 이용해주세요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.of(intro));

        assertThat(introService.draftStoreReply(owner, 31L, "주차 되나요？"))
                .isEqualTo(new ChatIntroResponse.ReplySource("주차 되나요?", "건물 뒤 주차장을 이용해주세요.", "/business?tab=chat-intro&chatIntroStore=31"));
        assertThat(introService.draftStoreReply(owner, 31L, "제 예약에 주차 되나요?")).isNull();
        verify(introRepository, never()).findByScopeKey("STORE:32");
        verify(introRepository, never()).save(any());
    }

    @Test
    void draftsPublicQuantitiesOnlyWhenTheCurrentStoreFaqSupportsThem() {
        Member owner = business(8L);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        ChatIntro intro = ChatIntro.forStore(31L);
        String answer = "방문 고객은 주차 두 시간 무료예요.";
        intro.replace(null, null, null, null, List.of(new ChatIntroItem("주차 되나요?", answer),
                new ChatIntroItem("단체 인원", "단체 인원은 6명까지예요."),
                new ChatIntroItem("영업 시간", "오전 10시부터 영업해요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.of(intro));

        assertThat(introService.draftStoreReply(owner, 31L, "주차 2시간 무료인가요?").answer()).isEqualTo(answer);
        assertThat(introService.draftStoreReply(owner, 31L, "주차2시간 무료인가요?").answer()).isEqualTo(answer);
        assertThat(introService.draftStoreReply(owner, 31L, "주차 두 시간 무료인가요?").answer()).isEqualTo(answer);
        assertThat(introService.draftStoreReply(owner, 31L, "주차 ２ 시간 무료인가요?").answer()).isEqualTo(answer);
        assertThat(introService.draftStoreReply(owner, 31L, "단체 인원 6인까지인가요?").answer()).contains("6명");
        assertThat(introService.draftStoreReply(owner, 31L, "영업 시간 오전 10시부터인가요?").answer()).contains("오전");
        assertThat(introService.draftStoreReply(owner, 31L, "주차 3시간 무료인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "주차3시간 무료인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "예약번호27 주차2시간 무료인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "주차 2시간 무료인가요? person＠example.test")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "주차 2시간 무료인가요? ٠١٠-١٢٣٤-٥٦٧٨")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "주말 주차 2시간 무료인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "영업 시간 오후 10시부터인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "제 예약에 주차 2시간 무료인가요?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "전화 번호 010-1234-5678 주차 2시간 무료? ")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "예약 번호 27 주차 2시간 무료?")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "주차 2시간 무료? 단체 인원 6명?")).isNull();
        verify(storeNewsService, never()).replyArticles(31L, "예약 번호 27 주차 2시간 무료?");
    }

    @Test
    void draftsFromOnePublishedArticleAndHandsConflictingOrPrivateQuestionsToTheOwner() {
        Member owner = business(8L);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        String publicId = "00000000-0000-4000-8000-000000000012";
        var article = new kr.it.reserve.feed.news.service.StoreNewsService.ReplyArticle("방문 안내", "정문을 이용해주세요.", publicId);
        when(storeNewsService.replyArticles(31L, "방문 안내")).thenReturn(List.of(article));
        assertThat(introService.draftStoreReply(owner, 31L, "방문 안내"))
                .isEqualTo(new ChatIntroResponse.ReplySource("방문 안내", "정문을 이용해주세요.", "/benefits/" + publicId));

        ChatIntro intro = ChatIntro.forStore(31L);
        intro.replace(null, null, null, null, List.of(new ChatIntroItem("방문 안내", "후문을 이용해주세요.")), owner.getId());
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.of(intro));
        assertThat(introService.draftStoreReply(owner, 31L, "방문 안내")).isNull();
        assertThat(introService.draftStoreReply(owner, 31L, "제 결제 환불 상태")).isNull();
        verify(storeNewsService, never()).replyArticles(31L, "제 결제 환불 상태");
    }

    @Test
    void proPreviewChecksPlanAndOwnershipBeforeReadingFaq() {
        Member owner = business(8L);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).minusDays(1));
        assertThatThrownBy(() -> introService.previewStoreReply(owner, 31L, "주차"))
                .isInstanceOfSatisfying(ChatException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        verifyNoInteractions(introRepository, storeRepository);

        Member other = business(9L);
        other.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(memberPlans.canPreviewStoreFaq(other)).thenReturn(true);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        assertThatThrownBy(() -> introService.previewStoreReply(other, 31L, "주차"))
                .isInstanceOfSatisfying(ChatException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        verifyNoInteractions(introRepository);
    }

    @Test
    void ownerSavesTrimmedQuestionsAndAnswersInOrder() {
        Member owner = business(8L);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.empty());
        when(introRepository.save(any(ChatIntro.class))).thenAnswer(call -> call.getArgument(0));

        ChatIntroResponse saved = introService.updateStoreIntro(owner, 31L, new ChatIntroRequest("  9월 30일은\n  임시 휴무예요  ", null, null, null, List.of(
                new ChatIntroRequest.Item("  주차 \n 되나요? ", "  건물 뒤편에\r\n2대 가능해요  "),
                new ChatIntroRequest.Item("반려동물 동반", "소형견만 가능해요"))));

        assertThat(saved.configured()).isTrue();
        assertThat(saved.notice()).isEqualTo("9월 30일은 임시 휴무예요");
        assertThat(saved.items()).containsExactly(
                new ChatIntroResponse.Item("주차 되나요?", "건물 뒤편에\n2대 가능해요"),
                new ChatIntroResponse.Item("반려동물 동반", "소형견만 가능해요"));
        assertThat(saved.updatedAt()).isNotNull();
    }

    @Test
    void blankNoticeAndEmptyListClearTheIntro() {
        Member owner = business(8L);
        ChatIntro existing = ChatIntro.forStore(31L);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.of(existing));

        ChatIntroResponse saved = introService.updateStoreIntro(owner, 31L, new ChatIntroRequest("   ", null, null, null, null));

        assertThat(saved.notice()).isNull();
        assertThat(saved.items()).isEmpty();
        verify(introRepository, never()).save(any());
    }

    @Test
    void anotherBusinessCannotEditTheStore() {
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, business(8L))));

        Member otherOwner = business(9L);
        ChatIntroRequest edit = request(1);
        assertThatThrownBy(() -> introService.updateStoreIntro(otherOwner, 31L, edit))
                .isInstanceOf(ChatException.class)
                .satisfies(error -> assertThat(((ChatException) error).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        verify(introRepository, never()).save(any());
    }

    @Test
    void aDemotedFormerOwnerCannotEditEvenWithTheOldOwnership() {
        Member former = Member.builder().id(8L).name("회원8").email("m8@example.com").role(Role.USER).build();
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, former)));

        ChatIntroRequest edit = request(1);
        assertThatThrownBy(() -> introService.updateStoreIntro(former, 31L, edit))
                .isInstanceOf(ChatException.class);
    }

    @Test
    void deletedStoresAreNotFoundForReadingAndWriting() {
        Store deleted = store(31L, business(8L));
        deleted.softDelete();
        when(storeRepository.findById(31L)).thenReturn(Optional.of(deleted));

        assertThatThrownBy(() -> introService.getStoreIntro(31L))
                .isInstanceOf(ChatException.class)
                .satisfies(error -> assertThat(((ChatException) error).getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        Member owner = business(8L);
        ChatIntroRequest edit = request(1);
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, edit))
                .isInstanceOf(ChatException.class);
    }

    @Test
    void rejectsMoreThanFiveItemsDuplicateQuestionsAndBlankAnswers() {
        Member owner = business(8L);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));

        ChatIntroRequest excessiveItems = request(6);
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, excessiveItems))
                .hasMessageContaining("5개까지");
        ChatIntroRequest duplicateQuestions = new ChatIntroRequest(null, null, null, null, List.of(
                new ChatIntroRequest.Item("주차", "가능"), new ChatIntroRequest.Item(" 주차 ", "불가")));
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, duplicateQuestions))
                .hasMessageContaining("같은 질문");
        ChatIntroRequest blankAnswer = new ChatIntroRequest(null, null, null, null, List.of(
                new ChatIntroRequest.Item("주차", "   ")));
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, blankAnswer))
                .hasMessageContaining("답변을 입력");
        ChatIntroRequest longQuestion = new ChatIntroRequest(null, null, null, null, List.of(
                new ChatIntroRequest.Item("질".repeat(41), "답")));
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, longQuestion))
                .hasMessageContaining("40자");
        ChatIntroRequest longNotice = new ChatIntroRequest("공".repeat(101), null, null, null, null);
        assertThatThrownBy(() -> introService.updateStoreIntro(owner, 31L, longNotice))
                .hasMessageContaining("100자");
        verify(introRepository, never()).save(any());
    }

    @Test
    void onlyAdminsSaveTheSupportIntro() {
        Member nonAdmin = business(8L);
        ChatIntroRequest edit = request(1);
        assertThatThrownBy(() -> introService.updateSupportIntro(nonAdmin, edit))
                .isInstanceOf(ChatException.class);

        Member admin = Member.builder().id(1L).name("관리자").email("admin@example.com").role(Role.ADMIN).build();
        when(introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)).thenReturn(Optional.empty());
        when(introRepository.save(any(ChatIntro.class))).thenAnswer(call -> call.getArgument(0));

        ChatIntroResponse saved = introService.updateSupportIntro(admin, request(2));

        assertThat(saved.configured()).isTrue();
        assertThat(saved.items()).hasSize(2).allSatisfy(item -> assertThat(item.answer()).isNotBlank());
    }

    @Test
    void storesCannotChangeTheirChatIdentityButCanWriteAGreeting() {
        Member owner = business(8L);
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, owner)));
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.empty());
        when(introRepository.save(any(ChatIntro.class))).thenAnswer(call -> call.getArgument(0));

        ChatIntroResponse saved = introService.updateStoreIntro(owner, 31L,
                new ChatIntroRequest(null, "  어서 오세요\r\n\n\n\n편하게 물어보세요  ", "RESERVE 고객지원", "https://cdn/x.png", null));

        assertThat(saved.greeting()).isEqualTo("어서 오세요\n\n편하게 물어보세요");
        assertThat(saved.displayName()).isNull();
        assertThat(saved.avatarUrl()).isNull();
    }

    @Test
    void supportAvatarMustBeAnUploadedFileAndTheOldOneIsQueuedForDeletion() {
        Member admin = Member.builder().id(1L).name("관리자").email("admin@example.com").role(Role.ADMIN).build();
        ChatIntro existing = ChatIntro.forSupport();
        existing.replace(null, null, null, "https://cdn/system/chat/support/old.png", java.util.List.of(), 1L);
        when(introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)).thenReturn(Optional.of(existing));
        when(fileStorageService.isManagedFileUnderPrefix("https://evil.example/x.png", "system/chat/support")).thenReturn(false);
        when(fileStorageService.isManagedFileUnderPrefix("https://cdn/system/chat/support/new.png", "system/chat/support")).thenReturn(true);

        assertThatThrownBy(() -> introService.updateSupportIntro(admin,
                new ChatIntroRequest(null, null, null, "https://evil.example/x.png", null)))
                .hasMessageContaining("올린 사진");

        ChatIntroResponse saved = introService.updateSupportIntro(admin,
                new ChatIntroRequest(null, null, "  리저브   도우미 ", "https://cdn/system/chat/support/new.png", null));
        assertThat(saved.displayName()).isEqualTo("리저브 도우미");
        assertThat(saved.avatarUrl()).isEqualTo("https://cdn/system/chat/support/new.png");
        verify(fileDeletionOutboxService).enqueue("https://cdn/system/chat/support/old.png", "CHAT_INTRO_AVATAR", null);
    }

    @Test
    void defaultsFillTheGreetingAndSupportIdentity() {
        when(introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)).thenReturn(Optional.empty());
        ChatIntroResponse support = introService.getSupportIntro();
        assertThat(support.greeting()).contains("{이름}").contains("관리자가 확인");
        assertThat(support.displayName()).isEqualTo("RESERVE 고객지원");
    }

    @Test
    void storeWithoutSettingsHasAnEmptyIntro() {
        when(storeRepository.findById(31L)).thenReturn(Optional.of(store(31L, business(8L))));
        when(introRepository.findByScopeKey("STORE:31")).thenReturn(Optional.empty());

        ChatIntroResponse intro = introService.getStoreIntro(31L);

        assertThat(intro.configured()).isFalse();
        assertThat(intro.items()).isEqualTo(Collections.emptyList());
    }

    private static ChatIntroRequest request(int count) {
        return new ChatIntroRequest("안녕하세요", null, null, null, java.util.stream.IntStream.rangeClosed(1, count)
                .mapToObj(index -> new ChatIntroRequest.Item("질문" + index, "답변" + index))
                .toList());
    }

    private static Member business(Long id) {
        return Member.builder().id(id).name("사업자" + id).email("business" + id + "@example.com")
                .role(Role.BUSINESS).build();
    }

    private static Store store(Long id, Member owner) {
        return Store.builder().id(id).owner(owner).name("가게" + id).status(StoreStatus.ACTIVE).build();
    }
}
