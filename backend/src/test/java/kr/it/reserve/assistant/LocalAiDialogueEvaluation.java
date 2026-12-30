package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.notification.service.ReservationNotificationService;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.mock.http.client.MockClientHttpResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.client.ExpectedCount;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.LocalTime;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;

/** 합성 가게와 모의 HTTP 전송을 사용해 실제 컨트롤러가 보낸 요청과 표시할 답을 검증한다. */
public final class LocalAiDialogueEvaluation {
    private static final UUID STORE = UUID.fromString("00000000-0000-4000-8000-000000000073");
    private static final String PLACEHOLDER = """
            {"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"평가 대기"}]}]}
            """;

    public static void main(String[] args) throws Exception {
        boolean local = args.length == 2 && "--local-faq".equals(args[0]);
        if (args.length != 0 && !local) throw new IllegalArgumentException("Expected --local-faq and the embedding directory");
        var json = new ObjectMapper();
        var sent = new AtomicReference<JsonNode>();
        var supplied = new AtomicReference<JsonNode>();
        var client = RestClient.builder();
        var http = MockRestServiceServer.bindTo(client).build();
        http.expect(ExpectedCount.manyTimes(), requestTo("https://api.openai.com/v1/responses")).andRespond(request -> {
            sent.set(json.readTree(((MockClientHttpRequest) request).getBodyAsBytes()));
            String body = supplied.get() == null ? PLACEHOLDER : supplied.get().toString();
            return new MockClientHttpResponse(body.getBytes(StandardCharsets.UTF_8), HttpStatus.OK);
        });
        var stores = mock(StoreService.class);
        var reservations = mock(ReservationService.class);
        var shop = StoreResponse.builder().id(73L).publicId(STORE.toString()).name("솔빛공방").address("새봄로 17")
                .openTime(LocalTime.of(10, 0)).closeTime(LocalTime.of(19, 0)).waitingIntakeMode("ONSITE").waitingTeams(3L)
                .reservationEnabled(true).bookingType("SLOT").noShowDeposit(7000).build();
        when(stores.findPublicByExactName(eq("솔빛공방"), anyInt())).thenReturn(List.of(shop));
        when(stores.getStoreByPublicId(STORE)).thenReturn(shop);
        when(stores.searchStoresPaged(any(), nullable(String.class), anyString(), anyInt(), anyInt(), any(), any()))
                .thenReturn(new PageImpl<>(List.of(shop)));
        when(reservations.getAvailability(eq(73L), any())).thenReturn(List.of(new SlotAvailabilityResponse("17:30", true, 3)));
        var member = Member.builder().id(7L).role(Role.ADMIN).build();
        var limits = mock(LocalAiTurnLimits.class);
        when(limits.offline()).thenReturn(local);
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(eq(7L), any())).thenReturn(() -> {});
        var model = new OpenAiStoreSearch(json, client, "sk-proj-synthetic-evaluation");
        var favorites = mock(FavoriteService.class);
        var posts = mock(SearchService.class);
        var chats = mock(ChatService.class);
        var notifications = mock(ReservationNotificationService.class);
        var inquiries = mock(AiSupportHandoffs.class);
        var reads = List.of(stores, posts, reservations, favorites, chats, notifications, inquiries);
        var mcp = local ? new LocalAiMcp(stores, posts, reservations, favorites, json, chats, notifications)
                : new LocalAiMcp(stores, posts, reservations, favorites, json);
        var controller = new LocalAiAssistantController(mcp, limits, model);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
        var metrics = new SimpleMeterRegistry();
        try (var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
             var worker = local ? new LocalStoreEmbeddingWorker(json, Path.of(args[1]),
                     Path.of("scripts", "local_search_embeddings.py").toAbsolutePath()) : null) {
            if (local) {
                worker.warmUp();
                var vectors = new PublicFaqVectorIndex(worker, mcp.help(), System::nanoTime);
                vectors.prepare(false);
                if (!vectors.ready()) throw new IllegalStateException("Local FAQ vectors not ready");
                controller.bindPublicFaqVectors(vectors);
                controller.bindInquiries(inquiries);
                controller.bindMetrics(metrics);
            }
            for (String line; (line = input.readLine()) != null;) {
                var item = json.readTree(line);
                if (item.has("similarities")) {
                    var help = mcp.help();
                    var query = PublicFaqQuery.parse("리저브 공개 FAQ " + item.path("question").asText(), help).orElseThrow();
                    var selected = Optional.ofNullable(query.direct());
                    if (selected.isEmpty() && query.searchable()) {
                        var candidates = help.articles().stream()
                                .map(a -> new PublicFaqVectorIndex.Match(a, item.path("similarities").path(a.id()).doubleValue()))
                                .sorted(Comparator.comparingDouble(PublicFaqVectorIndex.Match::score).reversed())
                                .limit(PublicFaqVectorIndex.CANDIDATES).toList();
                        selected = PublicFaqVectorIndex.groundedAnswer(query, candidates, help.articles());
                    }
                    var result = selected.map(a -> PublicHelp.excerpts(List.of(a))).orElseGet(() ->
                            LocalAiAssistantController.TurnResult.note("공개 FAQ에서 확인할 수 없어요."));
                    System.out.println("DIALOGUE " + json.writeValueAsString(result));
                    continue;
                }
                sent.set(null);
                supplied.set(item.get("response"));
                if (local) {
                    metrics.clear();
                    clearInvocations(reads.toArray());
                }
                var previous = item.hasNonNull("previous") ? json.treeToValue(item.get("previous"), LocalAiAssistantController.PreviousTurn.class) : null;
                var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), item.path("question").asText(), true, item.path("reasoningEffort").asText("medium"),
                        previous, item.path("currentStore").asBoolean() ? STORE.toString() : null);
                var out = json.createObjectNode();
                try {
                    var result = controller.search(turn).getBody().getData();
                    out.set("result", json.valueToTree(result));
                } catch (RuntimeException failed) {
                    out.put("error", failed.getClass().getSimpleName());
                }
                if (local) {
                    if (sent.get() != null) throw new IllegalStateException("Unexpected provider call in local mode");
                    var route = metrics.find("reserve.ai.public_faq").counter();
                    if (route != null) out.put("faqRoute", route.getId().getTag("route"));
                    out.set("reads", json.valueToTree(reads.stream()
                            .flatMap(mock -> mockingDetails(mock).getInvocations().stream())
                            .map(call -> call.getMethod().getName()).toList()));
                } else if (sent.get() != null) out.set("request", sent.get());
                System.out.println("DIALOGUE " + json.writeValueAsString(out));
            }
        } finally {
            metrics.close();
            controller.close();
            SecurityContextHolder.clearContext();
        }
    }
}
