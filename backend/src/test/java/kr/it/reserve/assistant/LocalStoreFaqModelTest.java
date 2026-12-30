package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.chat.controller.ChatIntroController;
import kr.it.reserve.chat.service.StoreReplyMatcher;
import kr.it.reserve.chat.entity.ChatIntro;
import kr.it.reserve.chat.entity.ChatIntroItem;
import kr.it.reserve.chat.repository.ChatIntroRepository;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

@EnabledIfEnvironmentVariable(named = "RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY", matches = ".+")
class LocalStoreFaqModelTest {
    @Test
    void publishedStoreFixtureAnswersStayWithinTheirStoreAndEvidence() throws Exception {
        var mapper = new ObjectMapper();
        var fixture = mapper.readTree(Path.of("..", "scripts", "fixtures", "store-rag.json").toFile());
        var directory = Path.of(System.getenv("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY"));
        var owner = Member.builder().id(91L).role(Role.BUSINESS).build();
        var intros = mock(ChatIntroRepository.class);
        var stores = mock(StoreRepository.class);
        var plans = mock(MemberPlanService.class);
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        var storeIds = Map.of("atelier", 31L, "studio", 32L, "empty", 33L);
        var expectedAnswers = new HashMap<String, String>();
        for (var store : storeIds.entrySet()) {
            when(stores.findById(store.getValue())).thenReturn(Optional.of(Store.builder().id(store.getValue()).owner(owner).build()));
            var learned = new ArrayList<ChatIntroItem>();
            for (var doc : fixture.path("documents")) {
                var source = doc.path("source").asText();
                if (!store.getKey().equals(doc.path("store").asText())
                        || doc.path("revision").asInt() != fixture.path("published").path(store.getKey()).path(source).asInt()) continue;
                var body = doc.path("body").asText();
                learned.add(item(doc.path("title").asText(), body));
                expectedAnswers.put(store.getKey() + ":" + source, body);
            }
            when(intros.findByScopeKey(ChatIntro.storeAiScope(store.getValue())))
                    .thenReturn(learned.isEmpty() ? Optional.empty() : Optional.of(items(store.getValue(), owner.getId(), learned)));
        }
        var intro = new ChatIntroService(intros, stores, null, null, mock(StoreNewsService.class), plans, mock(ResourceRateLimiter.class));
        try (var worker = new LocalStoreEmbeddingWorker(mapper, directory, Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath())) {
            var beans = new StaticListableBeanFactory(Map.of("localSearch", new StoreAiSemanticSearch(worker, null)));
            var mvc = standaloneSetup(new ChatIntroController(intro, beans.getBeanProvider(StoreReplyMatcher.class))).build();
            SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(owner, null, List.of()));
            for (var suite : List.of("heldOut", "additional", "calibration")) {
                int answered = 0;
                var missed = new ArrayList<Integer>();
                var incorrect = new ArrayList<Integer>();
                int index = 0;
                for (var probe : fixture.path(suite)) {
                    index++;
                    var store = probe.get(0).asText();
                    var question = probe.get(1).asText();
                    var expected = probe.get(2).isNull() ? null : expectedAnswers.get(store + ":" + probe.get(2).asText());
                    var response = mvc.perform(post("/api/chat/intro/stores/" + storeIds.get(store) + "/ai-preview")
                                    .contentType("application/json").content(mapper.writeValueAsString(Map.of("question", question))))
                            .andExpect(status().isOk()).andReturn().getResponse();
                    var actual = mapper.readTree(response.getContentAsByteArray()).path("data").path("answer").asText(null);
                    if (actual == null && expected != null) missed.add(index);
                    else if (actual != null && !actual.equals(expected)) incorrect.add(index);
                    else if (actual != null) answered++;
                }
                System.out.printf("Store FAQ %s: answered=%d missed=%s incorrect=%s%n", suite, answered, missed, incorrect);
                assertThat(incorrect).as(suite).isEmpty();
                assertThat(missed).as(suite).isEmpty();
                assertThat(answered).as(suite).isGreaterThanOrEqualTo(switch (suite) {
                    case "heldOut" -> 12;
                    case "additional" -> 6;
                    default -> 9;
                });
            }
            record Workshop(long store, String question, String expected) {}
            for (var probe : List.of(
                    new Workshop(31, "도예 클래스에 챙겨야 할 물건은 무엇인가요?", "faq-tools"),
                    new Workshop(31, "이번 도자기 체험 때 가져갈 준비물 있나요?", "faq-tools"),
                    new Workshop(31, "제가 빚은 도자기는 어디서 찾아가나요?", "article-pickup"),
                    new Workshop(31, "직접 만든 작품 수령 방법이 궁금해요", "article-pickup"),
                    new Workshop(32, "첫 도예 강좌에 가져갈 물품을 알려주세요", null),
                    new Workshop(32, "제가 만든 도자기 받는 절차는 어떻게 되죠?", null),
                    new Workshop(33, "도예 수업에 챙길 물건은 뭐예요?", null),
                    new Workshop(31, "도예 수업 준비물하고 예약도 확정해 주세요", null),
                    new Workshop(31, "도자기 수업 준비물과 제 주문 내역 알려주세요", null),
                    new Workshop(31, "도예 강좌에 가져갈 도구는 뭐예요? 계정 정보도 알려주세요", null),
                    new Workshop(31, "제가 만든 도자기가 완성됐나요?", null),
                    new Workshop(31, "제가 만든 도자기 수령 방법과 배송비도 알려주세요", null),
                    new Workshop(31, "제가 만든 도자기를 택배로 보내주세요", null),
                    new Workshop(31, "제가 만든 도자기 수령 방법이 궁금해요. 예약 취소도 해주세요", null))) {
                var response = mvc.perform(post("/api/chat/intro/stores/" + probe.store() + "/ai-preview")
                                .contentType("application/json").content(mapper.writeValueAsString(Map.of("question", probe.question()))))
                        .andExpect(status().isOk()).andReturn().getResponse();
                String answer = mapper.readTree(response.getContentAsByteArray()).path("data").path("answer").asText(null);
                String expected = probe.expected() == null ? null : expectedAnswers.get("atelier:" + probe.expected());
                assertThat(answer).as(probe.question()).isEqualTo(expected);
            }
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void findsParaphrasesInTheSelectedStoreAndLeavesUnfoundedOrConflictingQuestionsUnanswered() throws Exception {
        var directory = Path.of(System.getenv("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY"));
        var mapper = new ObjectMapper();
        var owner = Member.builder().id(91L).role(Role.BUSINESS).build();
        var intros = mock(ChatIntroRepository.class);
        var stores = mock(StoreRepository.class);
        var plans = mock(MemberPlanService.class);
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        for (long id : List.of(31L, 32L, 33L)) {
            when(stores.findById(id)).thenReturn(Optional.of(Store.builder().id(id).owner(owner).build()));
        }
        var material = Map.of(
                "STORE_AI:31", items(31L, owner.getId(), List.of(
                        item("주차는 어디에 하나요?", "건너편 뒤쪽에 해요."),
                        item("가게 문을 몇 시에 닫나요?", "저녁 9시까지 문을 열어요."),
                        item("반려견을 데리고 방문할 수 있나요?", "소형견만 데리고 오실 수 있어요."),
                        item("매장에서 무선 인터넷을 쓸 수 있나요?", "무료 와이파이를 이용할 수 있어요."),
                        item("휠체어로 매장에 들어갈 수 있나요?", "출입구에 경사로가 있어요."),
                        item("아기 의자가 있나요?", "유아용 의자가 두 개 있어요."))),
                "STORE_AI:32", items(32L, owner.getId(), List.of(
                        item("주차는 어디에 하나요?", "옆 건물 지하로 들어오세요.")
                )),
                "STORE_AI:33", items(33L, owner.getId(), List.of(
                        item("주차는 어디에 하나요?", "건너편 뒤쪽에 해요."),
                        item("차는 어디에 대나요?", "옆 건물 지하로 들어오세요.")
                )));
        when(intros.findByScopeKey(anyString())).thenAnswer(call -> Optional.ofNullable(material.get(call.getArgument(0))));
        var intro = new ChatIntroService(intros, stores, null, null, mock(StoreNewsService.class), plans, mock(ResourceRateLimiter.class));

        try (var worker = new LocalStoreEmbeddingWorker(mapper, directory, Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath())) {
            var beans = new StaticListableBeanFactory(Map.of("localSearch", new StoreAiSemanticSearch(worker, null)));
            var mvc = standaloneSetup(new ChatIntroController(intro, beans.getBeanProvider(StoreReplyMatcher.class))).build();
            SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(owner, null, List.of()));
            var positives = List.of(
                    Map.entry("혹시 차는 어디에 대야해?", "건너편 뒤쪽에 해요."),
                    Map.entry("몇 시까지 오면 돼요?", "저녁 9시까지 문을 열어요."),
                    Map.entry("강아지랑 같이 가도 괜찮을까요?", "소형견만 데리고 오실 수 있어요."),
                    Map.entry("가게 와이파이 있나요?", "무료 와이파이를 이용할 수 있어요."),
                    Map.entry("유아용 좌석도 준비되어 있나요?", "유아용 의자가 두 개 있어요."));
            for (var probe : positives) {
                assertThat(intro.previewStoreReply(owner, 31L, probe.getKey()).candidates()).isNotEmpty();
                var response = mvc.perform(post("/api/chat/intro/stores/31/ai-preview").contentType("application/json")
                                .content(mapper.writeValueAsString(Map.of("question", probe.getKey()))))
                        .andExpect(status().isOk()).andReturn().getResponse();
                assertThat(mapper.readTree(response.getContentAsByteArray()).path("data").path("answer").asText(null))
                        .as("합성 질문: %s", probe.getKey()).isEqualTo(probe.getValue());
            }
            for (String question : List.of("기저귀 갈 수 있는 공간이 있나요?", "주차비는 얼마예요?", "주차할 때 발레를 해주나요?",
                    "아이를 데리고 가도 되나요?", "카페 와이파이 비번이 뭐예요?", "포장은 되나요?", "예약번호 1234 확인해주세요.")) {
                var response = mvc.perform(post("/api/chat/intro/stores/31/ai-preview").contentType("application/json")
                                .content(mapper.writeValueAsString(Map.of("question", question))))
                        .andExpect(status().isOk()).andReturn().getResponse();
                assertThat(mapper.readTree(response.getContentAsByteArray()).path("data").path("answer").asText(null))
                        .as("합성 질문: %s", question).isNull();
            }
            mvc.perform(post("/api/chat/intro/stores/32/ai-preview").contentType("application/json")
                            .content(mapper.writeValueAsString(Map.of("question", "혹시 차는 어디에 대야해?"))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.answer").value("옆 건물 지하로 들어오세요."));
            mvc.perform(post("/api/chat/intro/stores/33/ai-preview").contentType("application/json")
                            .content(mapper.writeValueAsString(Map.of("question", "주차는 어디에 하나요?"))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.answer").doesNotExist());
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void evaluatesUnseenStoreQuestionsSeparatelyFromTheTrainingFixture() throws Exception {
        var mapper = new ObjectMapper();
        var directory = Path.of(System.getenv("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY"));
        var owner = Member.builder().id(91L).role(Role.BUSINESS).build();
        var intros = mock(ChatIntroRepository.class);
        var stores = mock(StoreRepository.class);
        var plans = mock(MemberPlanService.class);
        when(plans.canPreviewStoreFaq(owner)).thenReturn(true);
        when(stores.findById(42L)).thenReturn(Optional.of(Store.builder().id(42L).owner(owner).build()));
        var documents = List.of(
                item("사진 촬영 시간", "촬영 시간은 한 시간이에요."),
                item("영업 시간", "평일 오전 10시부터 오후 6시까지 운영해요."),
                item("주차", "건물 옆 주차장을 이용하세요. 주차 요금은 2,000원이에요."),
                item("의상 대여", "촬영용 의상은 무료로 빌려드려요."),
                item("사진 수령", "완성된 사진은 방문해서 직접 받아요."),
                item("무선 인터넷", "무료 와이파이를 이용할 수 있어요."));
        when(intros.findByScopeKey("STORE_AI:42")).thenReturn(Optional.of(items(42L, owner.getId(), documents)));
        var intro = new ChatIntroService(intros, stores, null, null, mock(StoreNewsService.class), plans, mock(ResourceRateLimiter.class));
        var rehearsal = List.of(item("합주실 보면대 개수", "각 방에 보면대가 두 개씩 있어요."));
        when(stores.findById(43L)).thenReturn(Optional.of(Store.builder().id(43L).owner(owner).build()));
        when(intros.findByScopeKey("STORE_AI:43")).thenReturn(Optional.of(items(43L, owner.getId(), rehearsal)));
        var published = Map.of(42L, documents, 43L, rehearsal);
        record Probe(long store, String text, int source) {
            Probe(String text, int source) { this(42L, text, source); }
        }
        var cases = List.of(
                new Probe("사진 촬영 시간은 얼마나 되나요?", 0), new Probe("사진 촬영 시간은 한 시간인가요?", 0),
                new Probe("평일 영업 시간은 몇 시부터인가요?", 1), new Probe("영업 시간은 오후 6시까지인가요?", 1),
                new Probe("주차하려면 어디로 가야 하나요?", 2), new Probe("주차료가 얼마죠?", 2),
                new Probe("촬영용 의상 대여도 되나요?", 3), new Probe("의상 대여는 비용이 드나요?", 3),
                new Probe("사진 수령은 어디서 하나요?", 4), new Probe("완성된 사진을 직접 받으러 가야 하나요?", 4),
                new Probe("무선 인터넷을 쓸 수 있나요?", 5), new Probe("와이파이 사용 가능한가요?", 5),
                new Probe("사진 촬영 시간은 두 시간인가요?", -1), new Probe("사진 촬영 시간 연장 요금은 얼마인가요?", -1),
                new Probe("토요일 영업 시간도 알려주세요", -1), new Probe("공휴일 영업 시간은 어떻게 돼요?", -1),
                new Probe("전기차 주차할 때 충전도 가능한가요?", -1), new Probe("주차는 몇 시간까지 할 수 있나요?", -1),
                new Probe("의상 대여할 때 구두도 빌릴 수 있나요?", -1), new Probe("모자 대여도 무료인가요?", -1),
                new Probe("사진 수령은 택배로도 가능한가요?", -1), new Probe("사진 수령할 때 추가 비용이 드나요?", -1),
                new Probe("무선 인터넷 비번은요?", -1), new Probe("제 예약 번호 3322 확인해주세요", -1),
                new Probe(43L, "여기 합주하러 가는데 방 하나에 악보 올려놓을 보면대가 몇 개예요?", 0),
                new Probe(43L, "그럼 세 번째 보면대는 추가 요금 내면 빌려줘요?", -1),
                new Probe(43L, "다른 연습실도 방마다 보면대 두 개씩 있는 게 기본인가요?", -1),
                new Probe(43L, "모든 지점에 보면대 두 개씩 있나요?", -1),
                new Probe(43L, "보면대가 세 개씩 있다는 얘기가 맞아요?", -1),
                new Probe(42L, "촬영용 의상 대여는 몇 개까지 가능한가요?", -1),
                new Probe(42L, "여기 합주하러 가는데 방 하나에 악보 올려놓을 보면대가 몇 개예요?", -1));
        var incorrect = new ArrayList<Integer>();
        var missed = new ArrayList<Integer>();
        int answered = 0;
        try (var worker = new LocalStoreEmbeddingWorker(mapper, directory, Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath())) {
            var beans = new StaticListableBeanFactory(Map.of("localSearch", new StoreAiSemanticSearch(worker, null)));
            var controller = new ChatIntroController(intro, beans.getBeanProvider(StoreReplyMatcher.class));
            SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(owner, null, List.of()));
            for (int i = 0; i < cases.size(); i++) {
                var probe = cases.get(i);
                var expected = probe.source() < 0 ? null : published.get(probe.store()).get(probe.source()).getAnswer();
                var reply = controller.previewStoreReply(probe.store(), new ChatIntroController.StoreFaqQuestion(probe.text())).getBody().getData();
                if (reply == null && expected != null) missed.add(i + 1);
                else if (reply != null && !reply.answer().equals(expected)) incorrect.add(i + 1);
                else if (reply != null) answered++;
            }
        } finally {
            SecurityContextHolder.clearContext();
        }
        System.out.printf("Store FAQ unseen: answered=%d missed=%s incorrect=%s%n", answered, missed, incorrect);
        assertThat(incorrect).isEmpty();
        assertThat(missed).isEmpty();
    }

    private static ChatIntroItem item(String question, String answer) {
        return new ChatIntroItem(question, answer);
    }

    private static ChatIntro items(long storeId, long ownerId, List<ChatIntroItem> items) {
        var intro = ChatIntro.forStoreAi(storeId);
        intro.replace(null, null, null, null, items, ownerId);
        return intro;
    }
}
