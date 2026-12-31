package kr.it.reserve.assistant;

import kr.it.reserve.favorite.service.FavoriteService;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpResponse;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class LocalAiStreamTest {
    private static final String API = "https://api.openai.com/v1/responses";
    private final ObjectMapper mapper = new ObjectMapper();
    private final UUID id = UUID.randomUUID();
    private final StoreService stores = mock(StoreService.class);
    private final SearchService posts = mock(SearchService.class);
    private final ReservationService reservations = mock(ReservationService.class);
    private final LocalAiTurnLimits limits = mock(LocalAiTurnLimits.class);
    private final Runnable release = mock(Runnable.class);
    private final RestClient.Builder client = RestClient.builder();
    private final MockRestServiceServer upstream = MockRestServiceServer.bindTo(client).build();
    private final LocalAiAssistantController controller = new LocalAiAssistantController(new LocalAiMcp(stores, posts, reservations, mock(FavoriteService.class), mapper),
            limits, new OpenAiStoreSearch(mapper, client, "sk-proj-stream-fixture"));
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final SimpleMeterRegistry metrics = new SimpleMeterRegistry();

    @AfterEach
    void close() {
        controller.close();
        metrics.close();
        SecurityContextHolder.clearContext();
    }

    @Test
    void localSelectionUsesPreviousGeneralTurnWithoutCallingOnlineProvider() throws Exception {
        admit();
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        when(qwen.ready()).thenReturn(true);
        when(limits.providerAvailable()).thenReturn(true);
        var status = controller.status().getBody().getData();
        assertThat(status.providerName()).isEqualTo("OpenAI");
        assertThat(status.localModel()).isEqualTo("Qwen3.5 4B");
        var previous = new LocalAiAssistantController.PreviousTurn("얼음은 왜 떠요?", "얼음은 물보다 밀도가 낮아요.");
        var followUp = new LocalAiAssistantController.Turn(id, "더 쉽게 말해줘", true, "medium", previous, null);
        when(qwen.chat(followUp.question(), previous)).thenReturn("같은 크기일 때 얼음이 물보다 가벼워요.");
        controller.streamLocal(followUp, response);
        var frames = events();
        assertThat(types(frames)).containsExactly("done");
        var answer = frames.getFirst().path("result");
        assertThat(answer.path("message").asText()).contains("가벼워요");
        assertThat(answer.path("privateData").asBoolean()).isTrue();
        assertThat(answer.path("localExplanation").asBoolean()).isTrue();
        assertThat(answer.has("deviceExplanation")).isFalse();
        verify(limits).reserveLookup(7, id);
        verify(limits, never()).reserveProvider(anyLong(), any());
        verify(release).run();
        upstream.verify();
    }

    @Test
    void localSelectionDoesNotUseExternalEmbeddingOrProviderForFaq() throws Exception {
        admit();
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        when(qwen.ready()).thenReturn(true);
        var index = mock(PublicFaqVectorIndex.class);
        controller.bindPublicFaqVectors(index);
        controller.streamLocal(turn("리저브 공개 FAQ: 후기는 어떻게 남기나요?"), response);
        assertThat(events().getLast().path("result").path("message").asText()).contains("공개 FAQ");
        verify(index, never()).find(any());
        verify(qwen, never()).chat(any(), any());
        verify(limits, never()).reserveProvider(anyLong(), any());
        upstream.verify();
    }

    @Test
    void pinnedLocalModelFailsClosedBeforeAndDuringGeneration() throws Exception {
        admit();
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        var question = turn("얼음이 물에 뜨는 이유는 뭐야?");
        assertThatThrownBy(() -> controller.streamLocal(question, response)).isInstanceOf(BusinessException.class);
        verify(limits, never()).acquire(anyLong(), any());
        when(qwen.ready()).thenReturn(true);
        controller.streamLocal(question, response);
        verify(qwen).chat(question.question(), null);
        assertThat(types(events())).containsExactly("error");
        verify(limits, never()).reserveProvider(anyLong(), any());
        verify(release).run();
        upstream.verify();
    }

    @Test
    void localSelectionKeepsAccountToolsOutOfTheModel() throws Exception {
        admit();
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        when(qwen.ready()).thenReturn(true);
        controller.streamLocal(turn("지금 계절 효과 꺼줄 수 있어?"), response);
        assertThat(events().getLast().path("result").hasNonNull("controls")).isTrue();
        verify(qwen, never()).chat(any(), any());
        verify(limits, never()).reserveProvider(anyLong(), any());
        upstream.verify();
    }

    @Test
    void flushesAnUnphasedGreetingInUtf8ThenCompletesOnce() throws Exception {
        admit();
        String body = frame(added("msg", 0, null)) + frame(delta("msg", 0, "안녕"))
                + frame(delta("msg", 0, "하세요!")) + completed(message("안녕하세요!", null));
        upstream.expect(requestTo(API)).andExpect(jsonPath("$.stream").value(true))
                .andExpect(jsonPath("$.tool_choice").value("none")).andExpect(jsonPath("$.store").value(false))
                .andRespond(withSuccess(body, MediaType.TEXT_EVENT_STREAM));
        controller.stream(turn("안녕?"), response);
        var events = events();
        assertThat(types(events)).containsExactly("delta", "delta", "done");
        assertThat(events.get(0).path("text").asText() + events.get(1).path("text").asText()).isEqualTo("안녕하세요!");
        assertThat(events.getLast().path("result").path("message").asText()).isEqualTo("안녕하세요!");
        assertThat(response.getContentType()).startsWith("application/x-ndjson");
        assertThat(response.getHeader("X-Accel-Buffering")).isEqualTo("no");
        assertThat(metrics.get("reserve.ai.stream.duration").tag("stage", "first_content").timer().count()).isOne();
        assertThat(metrics.get("reserve.ai.stream.duration").tag("stage", "verified").timer().count()).isOne();
        assertThat(metrics.get("reserve.ai.cache.responses").tag("result", "unreported").counter().count()).isOne();
        assertThat(controller.status().getBody().getData().cache()).isEqualTo(new LocalAiMetrics.CacheUsage(0, 1, 0, 0, null));
        assertThat(metrics.find("reserve.ai.tokens").meters()).isEmpty();
        verify(release).run();
        upstream.verify();
    }

    @Test
    void modelQuestionReturnsOnePublicSentenceInTheStreamWithoutUpstreamText() throws Exception {
        admit();
        controller.stream(turn("너 지금 무슨 모델을 써?"), response);
        var events = events();
        assertThat(types(events)).containsExactly("done");
        assertThat(events.getFirst().path("result").path("message").asText()).isEqualTo("사용 중인 모델명은 확인할 수 없어요.");
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        upstream.verify();
    }

    @Test
    void streamsADeviceChangeForConfirmationWithoutContactingTheProvider() throws Exception {
        admit();
        long before = System.currentTimeMillis();
        controller.stream(turn("다크 모드로 바꿔줘"), response);
        var events = events();
        assertThat(types(events)).containsExactly("phase", "done");
        assertThat(events.getFirst().path("phase").asText()).isEqualTo("prepare_preference_change");
        var result = events.getLast().path("result");
        assertThat(result.path("privateData").asBoolean()).isTrue();
        assertThat(result.hasNonNull("reservationAction")).isFalse();
        var controls = result.path("controls");
        assertThat(controls.path("kind").asText()).isEqualTo("change");
        assertThat(controls.path("setting").asText()).isEqualTo("theme");
        assertThat(controls.path("value").asText()).isEqualTo("dark");
        assertThat(controls.path("expiresAt").asLong()).isBetween(before + 300_000L, System.currentTimeMillis() + 300_000L);
        verify(limits, org.mockito.Mockito.never()).reserveProvider(anyLong(), any(UUID.class));
        upstream.verify();
    }

    @Test
    void continuesVisibleTextWithTheOriginalQuestionAndContext() throws Exception {
        admit();
        var previous = new LocalAiAssistantController.PreviousTurn("성수 카페 찾아줘", "공개 가게를 찾았어요.");
        var context = new LocalAiSearchContext(id.toString(), "카페", "성수", null, 2, null, null);
        String suffix = " 검색 결과를 카드에서 확인할 수 있어요.";
        String body = frame(added("continuation", 0, null)) + frame(delta("continuation", 0, suffix))
                + completed(message(suffix, null));
        upstream.expect(requestTo(API))
                .andExpect(jsonPath("$.store").value(false))
                .andExpect(jsonPath("$.tool_choice").value("none"))
                .andExpect(jsonPath("$.input[0].content[0].prompt_cache_breakpoint.mode").value("explicit"))
                .andExpect(jsonPath("$.input[2].content").value(previous.question()))
                .andExpect(jsonPath("$.input[4].content").value(org.hamcrest.Matchers.containsString("@selected")))
                .andExpect(jsonPath("$.input[5].content").value("검색 결과는 어떻게 볼 수 있어?"))
                .andExpect(jsonPath("$.input[6].role").value("assistant"))
                .andExpect(jsonPath("$.input[6].content").value("가게를 찾으면"))
                .andRespond(withSuccess(body, MediaType.TEXT_EVENT_STREAM));

        controller.stream(new LocalAiAssistantController.Turn(id, "검색 결과는 어떻게 볼 수 있어?", true, "medium", previous,
                id.toString(), context, "가게를 찾으면"), response);
        var events = events();
        assertThat(types(events)).containsExactly("delta", "done");
        assertThat(events.getFirst().path("text").asText()).isEqualTo(suffix);
        assertThat(events.getLast().at("/result/message").asText()).isEqualTo(suffix);
        verifyNoInteractions(stores, posts, reservations);
        verify(release).run();
        upstream.verify();
    }

    @Test
    void emitsOnlyARegisteredToolPhaseAtExecutionAndDoesNotPublishTheTentativePreface() throws Exception {
        admit();
        var store = StoreResponse.builder().name("공방").publicId(id.toString()).address("서울").build();
        when(stores.searchStoresPaged("공방", "rating", 0, 5, null, null)).thenAnswer(call -> {
            var events = events();
            assertThat(types(events)).containsExactly("phase");
            assertThat(events.getFirst().path("phase").asText()).isEqualTo("get_store_details");
            return new PageImpl<>(List.of(store));
        });
        var tool = Map.of("type", "function_call", "name", "get_store_details", "arguments", "{\"store\":\"공방\"}");
        String prefix = frame(added("msg", 0, null)) + frame(delta("msg", 0, "이미 예약했어요."))
                + frame(Map.of("type", "response.output_item.added", "output_index", 1, "item", tool))
                + frame(Map.of("type", "response.function_call_arguments.delta", "item_id", "ignored", "delta", "redacted-private"));
        upstream.expect(requestTo(API)).andExpect(jsonPath("$.tool_choice").value("auto"))
                .andRespond(withSuccess(prefix + completed(message("이미 예약했어요.", null), tool), MediaType.TEXT_EVENT_STREAM));
        controller.stream(turn("안녕, 공방 가게 상세 열어줘"), response);
        assertThat(types(events())).containsExactly("phase", "done");
        assertThat(response.getContentAsString(StandardCharsets.UTF_8)).doesNotContain("이미 예약", "redacted-private");
        assertThat(events().getLast().path("result").path("stores").get(0).path("publicId").asText()).isEqualTo(id.toString());
        verify(release).run();
        upstream.verify();
    }

    @Test
    void streamsDirectoryThenSlotChecksAndReturnsVerifiedCardsWithOneProviderCall() throws Exception {
        admit();
        var tomorrow = ServiceTime.today().plusDays(1);
        String arguments = """
                {"keyword":"카페","region":"성수","date":"tomorrow","guests":2,"fromTime":null,"untilTime":null,"period":"evening","reuseConditions":false}
                """;
        var tool = Map.of("type", "function_call", "name", LocalAiMcp.AVAILABLE_STORES, "arguments", arguments);
        upstream.expect(requestTo(API)).andRespond(withSuccess(completed(tool), MediaType.TEXT_EVENT_STREAM));
        when(stores.searchStoresPaged(new StoreService.SearchScope(null, null, "성수"), "카페", "rating", 0, 5, null, null))
                .thenAnswer(call -> {
                    assertThat(events()).extracting(event -> event.path("phase").asText()).containsExactly(LocalAiMcp.AVAILABLE_STORES);
                    return new PageImpl<>(List.of(StoreResponse.builder().id(1L).publicId(id.toString()).name("성수 카페").bookingType("SLOT").build()));
                });
        when(reservations.getAvailability(1L, tomorrow)).thenAnswer(call -> {
            assertThat(events()).extracting(event -> event.path("phase").asText()).containsExactly(LocalAiMcp.AVAILABLE_STORES, LocalAiMcp.AVAILABILITY);
            return List.of(new SlotAvailabilityResponse("19:30", true, 2));
        });

        controller.stream(turn("내일 저녁 성수에서 카페 두 명 갈 수 있는 곳 찾아줘"), response);
        var events = events();
        assertThat(types(events)).containsExactly("phase", "phase", "done");
        var answer = events.getLast().path("result");
        assertThat(answer.at("/searchContext/untilTime").asText()).isEqualTo("21:00");
        assertThat(answer.at("/stores/0/availability/times/0").asText()).isEqualTo("19:30");
        assertThat(answer.at("/stores/0/availability/guests").asInt()).isEqualTo(2);
        verify(release).run();
        upstream.verify();
    }

    @Test
    void refreshesSelectedAvailabilityForAPartyOnlyFollowupWithNoProviderRequest() throws Exception {
        admit();
        var date = ServiceTime.today().plusDays(1);
        var context = new LocalAiSearchContext(id.toString(), "카페", "성수", date.toString(), 2, "18:00", "21:00");
        var previous = new LocalAiAssistantController.PreviousTurn("내일 저녁 성수 카페 두 명", "이전 조회 결과\n성수 카페 · " + id, true);
        var selected = StoreResponse.builder().id(7L).publicId(id.toString()).name("성수 카페").bookingType("SESSION").build();
        when(stores.getStoreByPublicId(id)).thenReturn(selected);
        when(reservations.getAvailability(7L, date)).thenReturn(List.of(new SlotAvailabilityResponse("18:00", true, 2),
                new SlotAvailabilityResponse("20:00", true, 3), new SlotAvailabilityResponse("22:00", true, 3)));

        controller.stream(new LocalAiAssistantController.Turn(id, "그럼 3명은?", true, "high", previous, null, context), response);
        var events = events();
        assertThat(types(events)).containsExactly("phase", "done");
        assertThat(events.getFirst().path("phase").asText()).isEqualTo(LocalAiMcp.AVAILABILITY);
        var actual = events.getLast().at("/result/stores/0/availability");
        assertThat(actual.path("guests").asInt()).isEqualTo(3);
        assertThat(actual.path("times")).extracting(JsonNode::asText).containsExactly("20:00");
        verify(stores).getStoreByPublicId(id);
        verify(reservations).getAvailability(7L, date);
        verify(limits).acquire(7, id);
        verify(release).run();
        assertThat(metrics.find("reserve.ai.cache.responses").meters()).isEmpty();
        upstream.verify();
    }

    @Test
    void separatesPartyLookupsFromConfirmedReservationChanges() throws Exception {
        admit();
        var context = new LocalAiSearchContext(id.toString(), null, null, ServiceTime.today().plusDays(1).toString(), 2, null, null);
        String row = "앞서 조회한 가게\n성수 카페 · " + id;
        var applicable = new LocalAiAssistantController.PreviousTurn("가능한 곳을 찾아줘", row, true);
        for (String question : List.of("세 명이면 다른 동네는?", "3인 예약 취소해줘", "그럼 3명은 내일 밤 10시?", "성수 카페 3명은?")) {
            var turn = new LocalAiAssistantController.Turn(id, question, true, "medium", applicable, null, context);
            assertThat(LocalAiAvailability.selectedPartyChange(turn)).isNull();
        }
        for (var previous : List.of(new LocalAiAssistantController.PreviousTurn("질문", row),
                new LocalAiAssistantController.PreviousTurn("질문", "다른 가게 · " + UUID.randomUUID(), true),
                new LocalAiAssistantController.PreviousTurn("질문", "번호 " + id, true))) {
            assertThat(LocalAiAvailability.selectedPartyChange(new LocalAiAssistantController.Turn(id, "3인이면?", true, "medium", previous, null, context))).isNull();
        }
        controller.stream(new LocalAiAssistantController.Turn(id, "3명으로 예약 변경해줘", true, "medium", applicable, null, context), response);
        var events = events();
        assertThat(types(events)).containsExactly("done");
        var result = events.getLast().path("result");
        assertThat(result.path("privateData").asBoolean()).isTrue();
        assertThat(result.at("/reservationAction/kind").asText()).isEqualTo("UPDATE");
        assertThat(result.at("/reservationAction/guests").asInt()).isEqualTo(3);
        verify(limits, never()).reserveProvider(anyLong(), any(UUID.class));
        verifyNoInteractions(stores, posts, reservations);
        upstream.verify();
    }

    @Test
    void verifiesRefundEvidenceBeforePublishingEvenAnExplicitFinalPhase() throws Exception {
        admit();
        String invented = "무조건 전액을 돌려드려요. [[faq:cancel]]";
        upstream.expect(requestTo(API)).andRespond(withSuccess(frame(added("msg", 0, "final_answer"))
                + frame(delta("msg", 0, invented)) + completed(message(invented, "final_answer")), MediaType.TEXT_EVENT_STREAM));
        controller.stream(turn("환불 조건이 어떻게 되나요?"), response);
        assertThat(types(events())).containsExactly("done");
        assertThat(response.getContentAsString(StandardCharsets.UTF_8)).contains("취소 시점과 가게의 안내 조건").doesNotContain("무조건", "[[faq:");
        assertThat(metrics.get("reserve.ai.stream.duration").tag("stage", "first_content").timer().count()).isOne();
        assertThat(metrics.get("reserve.ai.stream.duration").tag("stage", "first_content").timer().totalTime(SECONDS))
                .isEqualTo(metrics.get("reserve.ai.stream.duration").tag("stage", "verified").timer().totalTime(SECONDS));
        upstream.verify();
    }

    @Test
    void forwardsTheAuthorizedMessageBeforeCompletionAcrossSplitKoreanBytesAndDropsInternalContent() throws Exception {
        var firstDelta = new CountDownLatch(1);
        var delivered = new StringBuilder();
        var parser = new LocalAiProviderStream(mapper, false, false, text -> { delivered.append(text); firstDelta.countDown(); });
        try (var in = new PipedInputStream(8192); var out = new PipedOutputStream(in); var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = executor.submit(() -> parser.read(in));
            String prefix = ": heartbeat\r\n\r\n" + frame(added("hidden", 0, "commentary")) + frame(delta("hidden", 0, "비공개"))
                    + frame(added("answer", 1, "final_answer")) + frame(delta("answer", 0, "틀린 인덱스")) + frame(delta("answer", 1, "한글"));
            for (byte value : prefix.getBytes(StandardCharsets.UTF_8)) { out.write(value); out.flush(); }
            assertThat(firstDelta.await(3, SECONDS)).isTrue();
            assertThat(delivered.toString()).isEqualTo("한글");
            assertThat(pending.isDone()).isFalse();
            out.write((frame(delta("answer", 1, " [[fa")) + frame(delta("answer", 1, "q:made-up]]"))
                    + completed(message("한글", "final_answer"))).getBytes(StandardCharsets.UTF_8));
            out.flush();
            assertThat(pending.get(3, SECONDS).path("status").asText()).isEqualTo("completed");
            assertThat(delivered.toString()).isEqualTo("한글 ");
        }
    }

    @Test
    void dedicatedHttpRouteEnforcesLimitsAndConsentBeforeLocalGeneration() throws Exception {
        admit();
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        when(qwen.ready()).thenReturn(true);
        when(limits.acquire(7, id)).thenThrow(new LocalAiFailure(LocalAiFailure.Reason.LOCAL_MINUTE));
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var path = "/api/ai/turns/local/stream";
        var denied = new LocalAiAssistantController.Turn(id, "안녕", false, "medium", null, null);
        assertThatThrownBy(() -> controller.streamLocal(denied, response)).isInstanceOf(BusinessException.class);
        verify(limits, never()).acquire(anyLong(), any());
        var result = mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(turn("얼음이 뜨는 원리는?")))).andReturn().getResponse();
        assertThat(result.getStatus()).isEqualTo(429);
        assertThat(mapper.readTree(result.getContentAsString(StandardCharsets.UTF_8)).at("/data/code").asText()).isEqualTo("LOCAL_MINUTE");
        assertSingleFailure("LOCAL_MINUTE", 429);
        verify(qwen, never()).chat(any(), any());
        verify(limits, never()).reserveProvider(anyLong(), any());
        upstream.verify();
    }

    @Test
    void returnsALocalMinuteLimitBeforeAnyProviderRequestOrStream() throws Exception {
        admit();
        when(limits.acquire(7, id)).thenThrow(new LocalAiFailure(LocalAiFailure.Reason.LOCAL_MINUTE));
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var result = mvc.perform(post("/api/ai/turns/stream").contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(turn("성수 카페 찾아줘")))).andReturn().getResponse();

        assertThat(result.getStatus()).isEqualTo(429);
        assertThat(mapper.readTree(result.getContentAsString(StandardCharsets.UTF_8)).at("/data/code").asText()).isEqualTo("LOCAL_MINUTE");
        verify(limits, never()).stopForCredits();
        verifyNoInteractions(release, stores, reservations);
        upstream.verify();
    }

    @ParameterizedTest
    @CsvSource({"400,PROVIDER_REQUEST", "401,PROVIDER_MAINTENANCE", "403,PROVIDER_MAINTENANCE", "500,PROVIDER_UNAVAILABLE",
            "503,PROVIDER_UNAVAILABLE", "0,PROVIDER_CONNECTION"})
    void countsUpstreamErrorsInsideTheSuccessfulHttpStreamWithoutForwardingDetails(int status, String reason) throws Exception {
        admit();
        upstream.expect(requestTo(API)).andRespond(status == 0
                ? withException(new IOException("untrusted detail"))
                : withStatus(HttpStatus.valueOf(status)).body("untrusted detail"));

        var logger = (Logger) LoggerFactory.getLogger(OpenAiStoreSearch.class);
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            controller.stream(turn("내용을 설명해줘"), response);
            if (status != 0) {
                assertThat(appender.list).extracting(ILoggingEvent::getFormattedMessage)
                        .containsExactly("AI provider request rejected: status=" + status + ", reason=" + reason);
            }
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(types(events())).containsExactly("error");
        var event = events().getFirst();
        assertThat(event.path("code").asText()).isEqualTo(reason);
        assertThat(event.path("message").asText()).isNotBlank();
        assertThat(event.path("status").asInt()).isEqualTo(503);
        assertThat(response.getContentAsString(StandardCharsets.UTF_8)).doesNotContain("untrusted", "내용을 설명해줘");
        assertSingleFailure(reason, 503);
        verify(limits).reserveProvider(7, id);
        boolean denied = status == 401 || status == 403;
        if (denied) assertThat(event.path("message").asText()).isEqualTo("AI 답변 기능을 점검하고 있어요. 잠시 후 다시 시도해주세요.");
        verify(limits, times(denied ? 1 : 0)).pauseForProviderAccess();
        verify(limits, never()).stopForCredits();
        verify(release).run();
        upstream.verify();
    }

    @ParameterizedTest
    @CsvSource({"TURN_INTERNAL,503", "TURN_PROCESSING,403", "LIMIT_UNAVAILABLE,503"})
    void countsLocalFailuresWithoutCallingProviderOrLeakingTheException(String reason, int status) throws Exception {
        admit();
        RuntimeException cause = switch (reason) {
            case "TURN_PROCESSING" -> new BusinessException("untrusted detail", HttpStatus.FORBIDDEN);
            case "LIMIT_UNAVAILABLE" -> new LocalAiFailure(LocalAiFailure.Reason.LIMIT_UNAVAILABLE);
            default -> new IllegalStateException("untrusted detail");
        };
        doThrow(cause).when(limits).reserveLookup(7, id);
        controller.stream(turn("무슨 모델이야?"), response);
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(types(events())).containsExactly("error");
        assertThat(events().getFirst().path("status").asInt()).isEqualTo(status);
        assertThat(response.getContentAsString(StandardCharsets.UTF_8)).doesNotContain("untrusted", "무슨 모델이야");
        assertSingleFailure(reason, status);
        verify(limits, never()).reserveProvider(anyLong(), any());
        verify(limits, never()).pauseForProviderAccess();
        verify(release).run();
        upstream.verify();
    }

    private void assertSingleFailure(String reason, int status) {
        assertThat(metrics.get("reserve.ai.failures").counters()).hasSize(1);
        assertThat(metrics.get("reserve.ai.failures").tags("reason", reason, "status", Integer.toString(status)).counter().count()).isOne();
    }

    @ParameterizedTest
    @ValueSource(strings = {"truncated", "oversized", "malformed", "incomplete", "failed", "credit", "quota", "rate"})
    void errorsOnceWithoutUsingToolsOrKeepingTheLease(String failure) throws Exception {
        admit();
        String body = switch (failure) {
            case "truncated" -> frame(added("msg", 0, "final_answer")) + "data: {";
            case "oversized" -> "data: " + " ".repeat(70_000) + "\n\n";
            case "malformed" -> "data: {\"type\":3}{}\n\n";
            case "incomplete" -> frame(Map.of("type", "response.incomplete", "response", Map.of("status", "incomplete",
                    "incomplete_details", Map.of("reason", "max_output_tokens"), "usage", Map.of("input_tokens", 5, "input_tokens_details", Map.of("cached_tokens", 2), "output_tokens", 8))));
            case "credit" -> frame(Map.of("type", "response.failed", "response", Map.of("error", Map.of("code", "credit_balance_exhausted"))));
            case "quota" -> frame(Map.of("type", "error", "code", "project_spend_limit_exceeded"));
            case "rate" -> frame(Map.of("type", "error", "code", "slow_down"));
            default -> frame(Map.of("type", "error", "code", "server_error", "message", "untrusted debug text"));
        };
        upstream.expect(requestTo(API)).andRespond(withSuccess(body, MediaType.TEXT_EVENT_STREAM));
        controller.stream(turn("내용을 설명해줘"), response);
        assertThat(types(events())).containsExactly("error");
        assertThat(events().getFirst().path("status").asInt()).isEqualTo(failure.equals("incomplete") ? 422 : 503);
        assertThat(response.getContentAsString(StandardCharsets.UTF_8)).doesNotContain("untrusted");
        String reason = switch (failure) {
            case "credit" -> "PROVIDER_CREDITS";
            case "quota" -> "PROVIDER_QUOTA";
            case "rate" -> "PROVIDER_RATE";
            case "incomplete" -> "";
            case "failed" -> "PROVIDER_UNAVAILABLE";
            default -> "PROVIDER_RESPONSE";
        };
        assertThat(events().getFirst().path("code").asText()).isEqualTo(reason);
        assertSingleFailure(reason.isEmpty() ? "TURN_PROCESSING" : reason, failure.equals("incomplete") ? 422 : 503);
        verify(limits, times(failure.equals("credit") || failure.equals("quota") ? 1 : 0)).stopForCredits();
        if (failure.equals("incomplete")) {
            assertThat(metrics.get("reserve.ai.cache.responses").tag("result", "hit").counter().count()).isOne();
            assertThat(metrics.get("reserve.ai.tokens").tag("kind", "input_cache_read").counter().count()).isEqualTo(2);
            assertThat(metrics.get("reserve.ai.tokens").tag("kind", "input_unclassified").counter().count()).isEqualTo(3);
            assertThat(metrics.get("reserve.ai.tokens").tag("kind", "output_unclassified").counter().count()).isEqualTo(8);
            assertThat(metrics.find("reserve.ai.tokens").tag("kind", "output_reasoning").counter()).isNull();
        } else {
            assertThat(metrics.find("reserve.ai.cache.responses").meters()).isEmpty();
            assertThat(metrics.find("reserve.ai.tokens").meters()).isEmpty();
        }
        assertThat(metrics.get("reserve.ai.stream.duration").tag("stage", "verified").timer().count()).isZero();
        verify(release).run();
        verifyNoInteractions(stores, posts, reservations);
        upstream.verify();
    }

    @Test
    void stoppingMidBodySuppressesFurtherEventsAndReleasesOnlyTheOwnersTurn() throws Exception {
        admit();
        var opening = new CountDownLatch(1);
        try (var in = new PipedInputStream(); var out = new PipedOutputStream(in); var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            upstream.expect(requestTo(API)).andRespond(request -> {
                var result = new MockClientHttpResponse(in, HttpStatus.OK);
                result.getHeaders().setContentType(MediaType.TEXT_EVENT_STREAM);
                opening.countDown();
                return result;
            });
            var turn = executor.submit(() -> {
                login(7);
                try { controller.stream(turn("오늘 갈 가게를 찾아줘"), response); }
                finally { SecurityContextHolder.clearContext(); }
            });
            assertThat(opening.await(4, SECONDS)).isTrue();
            out.write(": waiting\n\n".getBytes(StandardCharsets.UTF_8));
            out.flush();
            login(8);
            controller.stop(id);
            assertThat(turn.isDone()).isFalse();
            login(7);
            controller.stop(id);
            turn.get(4, SECONDS);
            assertThat(types(events())).containsExactly("error");
            assertThat(events().getFirst().path("status").asInt()).isEqualTo(409);
            assertThat(metrics.find("reserve.ai.tokens").meters()).isEmpty();
            assertThat(metrics.find("reserve.ai.cache.responses").meters()).isEmpty();
            verify(release).run();
            verifyNoInteractions(stores, posts, reservations);
            upstream.verify();
        }
    }

    @Test
    void rejectsBrokenUtf8AndProviderTerminationWithoutACompletedResponse() {
        var parser = new LocalAiProviderStream(mapper, true, false, text -> {});
        assertThatThrownBy(() -> parser.read(new ByteArrayInputStream(new byte[]{'d', (byte) 0xff}))).isInstanceOf(IOException.class);
        assertThatThrownBy(() -> parser.read(new ByteArrayInputStream("data: [DONE]\n\n".getBytes(StandardCharsets.UTF_8))))
                .isInstanceOf(BusinessException.class);
    }

    private void admit() {
        controller.bindMetrics(metrics);
        login(7);
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(7, id)).thenReturn(release);
    }
    private void login(long memberId) {
        var member = mock(Member.class);
        when(member.isAdmin()).thenReturn(true);
        when(member.getId()).thenReturn(memberId);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
    }
    private LocalAiAssistantController.Turn turn(String question) {
        return new LocalAiAssistantController.Turn(id, question, true, "medium", null, null);
    }
    private List<JsonNode> events() throws IOException {
        var events = new ArrayList<JsonNode>();
        for (String line : response.getContentAsString(StandardCharsets.UTF_8).lines().toList()) {
            if (!line.isBlank()) events.add(mapper.readTree(line));
        }
        return events;
    }
    private static List<String> types(List<JsonNode> events) {
        return events.stream().map(event -> event.path("type").asText()).toList();
    }
    private String frame(Object event) throws IOException {
        return "event: response\r\ndata: " + mapper.writeValueAsString(event) + "\r\n\r\n";
    }
    private String completed(Object... items) throws IOException {
        return frame(Map.of("type", "response.completed", "response", Map.of("status", "completed", "output", List.of(items))));
    }
    private Map<String, Object> added(String id, int index, String phase) {
        var item = new java.util.LinkedHashMap<String, Object>(message("", phase));
        item.put("id", id);
        return Map.of("type", "response.output_item.added", "output_index", index, "item", item);
    }
    private static Map<String, Object> message(String text, String phase) {
        var content = List.of(Map.of("type", "output_text", "text", text));
        return phase == null ? Map.of("type", "message", "role", "assistant", "content", content)
                : Map.of("type", "message", "role", "assistant", "phase", phase, "content", content);
    }
    private static Map<String, Object> delta(String item, int index, String text) {
        return Map.of("type", "response.output_text.delta", "item_id", item, "output_index", index, "content_index", 0, "delta", text);
    }
}
