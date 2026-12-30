package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.util.concurrent.Futures;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.grpc.Collections.CollectionOperationResponse;
import io.qdrant.client.grpc.Collections.VectorParams;
import io.qdrant.client.grpc.Points.QueryPoints;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.ai.embedding.EmbeddingRequest;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class LocalHybridSearchTest {
    private final PublicHelp help = new PublicHelp(new ObjectMapper());

    @Test
    void noriRemovesParticlesAndRrfUsesBothRankingsWithoutRewardingMissingHits() {
        var keywords = new LocalHybridSearch(List.of("주차장에서 차량을 찾아요", "의상 대여", "촬영 예약"));
        double[] scores = keywords.bm25("주차장으로");
        assertThat(scores[0]).isPositive();
        assertThat(scores[1]).isZero();
        assertThat(scores[2]).isZero();
        assertThat(keywords.rank("주차장으로", new double[]{0.8, 0.81, 0.4})).containsExactly(0, 1, 2);
        assertThat(LocalHybridSearch.fuse(new double[]{0.8, 0.9, 0.7}, new double[]{1, 0, 2})).containsExactly(2, 0, 1);
        assertThat(LocalHybridSearch.fuse(new double[]{0.8, 0.8, -1}, new double[]{0, 2, 0})).containsExactly(1, 0);
        assertThat(LocalHybridSearch.fuse(new double[]{0, Double.NaN}, new double[]{0, 0})).isEmpty();
        assertThat(new LocalHybridSearch(List.of("다른 가게")).bm25("주차장")).containsExactly(0);
    }

    @Test
    void aSpringToolOnlyAcceptsOnePublicQuestionAndReturnsATrustedSourceId() {
        var count = new AtomicInteger();
        var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        var tool = new LocalFaqTool(help, question -> {
            count.incrementAndGet();
            return Optional.of(review);
        });
        assertThat(tool.getToolDefinition().inputSchema()).contains("\"additionalProperties\":false");
        for (var input : List.of("{}", "[]", "{\"question\":true}", "{\"question\":\"  \"}",
                "{\"question\":\"예약\",\"storeId\":7}", "{\"question\":\"예약\",\"question\":\"후기\"}",
                "{\"question\":\"후기\"}{}", "{\"question\":\"" + "가".repeat(161) + "\"}")) {
            assertThatThrownBy(() -> tool.call(input)).isInstanceOf(IllegalArgumentException.class);
        }
        for (String rejected : List.of("내 예약번호 1234", "받은 메시지 원문", "가게 등록비와 심사 기간", "리뷰 수정 쿠폰", "오늘 날씨는요?")) {
            assertThat(tool.call("{\"question\":\"" + rejected + "\"}")).isEqualTo("{}");
        }
        assertThat(count.get()).isZero();
        var query = query("방문 후기 남기는 화면이 어딘가요?");
        assertThat(tool.find(query)).contains(review);
        assertThat(count.get()).isEqualTo(1);
        assertThat(tool.call("{\"question\":\"리뷰는 언제 작성할 수 있나요?\"}")).isEqualTo("{\"articleId\":\"review\"}");
        assertThat(count.get()).isEqualTo(1);
        assertThat(tool.resolve(query, "{\"articleId\":\"unknown\"}")).isEmpty();
        assertThat(tool.resolve(query, "{\"articleId\":\"payment\"}")).isEmpty();
        assertThat(tool.resolve(query("다녀온 소감은 어디에 남기나요?"), "{\"articleId\":\"payment\"}")).isEmpty();
        assertThat(tool.call("{\"question\":\"일정을 철회하는 방법은?\"}")).isEqualTo("{}");
        assertThatThrownBy(() -> tool.resolve(query, "{\"articleId\":\"review\",\"answer\":\"임의 답변\"}"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void doesNotWriteOrDeleteACollectionItDidNotCreate() {
        var client = mock(QdrantClient.class);
        when(client.createCollectionAsync(anyString(), any(VectorParams.class)))
                .thenReturn(Futures.immediateFailedFuture(new IllegalStateException("Already exists")));
        try (var local = new LocalFaqQdrant(client, true)) {
            local.publish(List.of(new LocalPublicFaqVectors.Example(0, PublicFaqVectorIndex.documentId("synthetic"), pair(0))));
        }
        verify(client, never()).upsertAsync(anyString(), anyList());
        verify(client, never()).deleteCollectionAsync(anyString());
    }

    @Test
    void anInFlightQuestionCannotReadTheReplacementOrder() throws Exception {
        var client = mock(QdrantClient.class);
        var created = CollectionOperationResponse.newBuilder().setResult(true).build();
        when(client.createCollectionAsync(anyString(), any(VectorParams.class))).thenReturn(Futures.immediateFuture(created));
        when(client.upsertAsync(anyString(), anyList())).thenReturn(Futures.immediateFuture(null));
        when(client.deleteCollectionAsync(anyString())).thenReturn(Futures.immediateFuture(created));
        var previous = List.of(new LocalPublicFaqVectors.Example(0, PublicFaqVectorIndex.documentId("previous"), pair(0)));
        var next = List.of(new LocalPublicFaqVectors.Example(0, PublicFaqVectorIndex.documentId("next"), pair(1)));
        try (var local = new LocalFaqQdrant(client, true)) {
            local.publish(previous);
            local.publish(next);
            assertThat(local.scores(pair(0), previous)).isEmpty();
        }
        verify(client, never()).queryAsync(any(QueryPoints.class));
    }

    @Test
    void missingQdrantResultsAndDisconnectsKeepCpuEvidenceAndTopicChecks() throws Exception {
        var client = mock(QdrantClient.class);
        var created = CollectionOperationResponse.newBuilder().setResult(true).build();
        when(client.createCollectionAsync(anyString(), any(VectorParams.class))).thenReturn(Futures.immediateFuture(created));
        when(client.upsertAsync(anyString(), anyList())).thenReturn(Futures.immediateFuture(null));
        when(client.deleteCollectionAsync(anyString())).thenReturn(Futures.immediateFuture(created));
        when(client.queryAsync(any(QueryPoints.class))).thenReturn(Futures.immediateFuture(List.of()))
                .thenReturn(Futures.immediateFailedFuture(new IllegalStateException("Not connected")));
        var worker = mock(LocalStoreEmbeddingWorker.class);
        when(worker.dimensions()).thenReturn(768);
        var article = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        String question = "방문 후기 남기는 화면이 어딘가요?";
        when(worker.embed(anyList())).thenAnswer(call -> call.<List<String>>getArgument(0).stream()
                .map(text -> pair(question.equals(text) || article.q().equals(text) ? 0 : 1)).toList());
        String name;
        try (var local = new LocalFaqQdrant(client, true)) {
            name = local.collection();
            var index = new PublicFaqVectorIndex(worker, help, local, System::nanoTime);
            assertThat(index.prepare(false)).isTrue();
            assertThat(index.find(query(question))).contains(article);
            assertThat(index.find(query(question))).contains(article);
            assertThat(index.ready()).isTrue();
            assertThat(index.find(query("리뷰 작성하고 쿠폰도 받을 수 있나요?"))).isEmpty();
        }
        verify(client).deleteCollectionAsync(eq(name));
    }

    @Test
    void invalidSpringEmbeddingInputsAreRejectedBeforeTheWorkerStarts() {
        try (var worker = new LocalStoreEmbeddingWorker(new ObjectMapper(), Path.of("missing"), Path.of("missing"))) {
            for (var inputs : List.of(List.of(" "), List.of("가".repeat(351)), java.util.Collections.nCopies(12, "키워드"))) {
                assertThatThrownBy(() -> worker.call(new EmbeddingRequest(inputs, null))).isInstanceOf(IllegalArgumentException.class);
            }
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY", matches = ".+")
    @EnabledIfEnvironmentVariable(named = "RESERVE_RAG_QDRANT_TEST", matches = "true")
    void localCpuRoundTripUsesOnlyThisRunsSyntheticCollection() throws Exception {
        var directory = Path.of(System.getenv("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY"));
        var script = Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath();
        String name;
        try (var worker = new LocalStoreEmbeddingWorker(new ObjectMapper(), directory, script);
             var local = new LocalFaqQdrant(PublicFaqVectorConfiguration.localClient(PublicFaqVectorIndexTest.testPort()), true)) {
            name = local.collection();
            assertThat(name).startsWith("reserve_test_faq_cpu_");
            var index = new PublicFaqVectorIndex(worker, help, local, System::nanoTime);
            worker.warmUp();
            assertThat(index.prepare(false)).isTrue();
            var output = worker.call(new EmbeddingRequest(List.of("가게 등록", "방문 후기", "가게 등록"), null)).getResults();
            assertThat(output).hasSize(3);
            assertThat(output.get(2).getIndex()).isEqualTo(2);
            assertThat(output.get(0).getOutput()).hasSize(768).containsExactly(output.get(2).getOutput());
            var scores = local.scores(output.getFirst().getOutput()).orElseThrow();
            assertThat(scores).hasSize(help.articles().stream().mapToInt(article -> 1 + article.searchQuestions().size()).sum());
            for (String text : List.of("점주가 운영하는 가게를 올리려면 어떤 절차가 필요해요?", "매장에서 방문 후기를 어디에 남길 수 있나요?")) {
                var query = query(text);
                assertThat(query.direct()).isNull();
                assertThat(index.find(query).map(PublicHelp.Article::id)).contains(text.startsWith("점주") ? "store-registration" : "review");
            }
            for (String text : List.of("방문 후기에 동영상을 첨부할 수 있나요?", "입점 심사 기간을 알려주세요", "메시지 원문")) {
                assertThat(index.find(query(text))).isEmpty();
            }
        }
        try (var client = PublicFaqVectorConfiguration.localClient(PublicFaqVectorIndexTest.testPort())) {
            assertThat(client.collectionExistsAsync(name).get()).isFalse();
        }
    }

    private PublicFaqQuery query(String text) {
        return PublicFaqQuery.parse("RESERVE FAQ: " + text, help).orElseThrow();
    }

    private static float[] pair(int column) {
        float[] vector = new float[2 * LocalStoreEmbeddingWorker.MODEL_DIMENSIONS];
        vector[column] = 1;
        vector[LocalStoreEmbeddingWorker.MODEL_DIMENSIONS + column] = 1;
        return vector;
    }
}
