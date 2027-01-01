package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.util.concurrent.Futures;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.grpc.Collections.CollectionConfig;
import io.qdrant.client.grpc.Collections.CollectionInfo;
import io.qdrant.client.grpc.Collections.CollectionParams;
import io.qdrant.client.grpc.Collections.Distance;
import io.qdrant.client.grpc.Collections.VectorParams;
import io.qdrant.client.grpc.Collections.VectorsConfig;
import io.qdrant.client.grpc.Common.PointId;
import io.qdrant.client.grpc.Points.QueryPoints;
import io.qdrant.client.grpc.Points.RetrievedPoint;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.Embedding;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.embedding.EmbeddingRequest;
import org.springframework.ai.embedding.EmbeddingResponse;
import org.springframework.ai.vectorstore.qdrant.QdrantVectorStore;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PublicFaqVectorIndexTest {
    @Test
    void unsafeCorpusAndSearchNeverReachEmbeddingsOrQdrant() throws Exception {
        var client = mock(QdrantClient.class);
        var vectors = mock(QdrantVectorStore.class);
        var embeddings = mock(EmbeddingModel.class);
        var article = new PublicHelp.Article("example", "질문", "답변", List.of(), List.of("entY=0000000"),
                List.of(), List.of(), List.of());
        var source = new QdrantPublicFaqVectors(client, "fixture", vectors, embeddings, List.of(article), "fixture");
        assertThat(source.prepare(false).ready()).isFalse();
        assertThat(source.prepare(true).ready()).isFalse();
        assertThat(source.find(new PublicFaqQuery("lat=000", null, null, true))).isEmpty();
        verifyNoInteractions(client, vectors, embeddings);
    }

    static int testPort() {
        return Integer.parseInt(System.getenv().getOrDefault("RESERVE_RAG_QDRANT_TEST_PORT", "6334"));
    }

    private final PublicHelp help = new PublicHelp(new ObjectMapper());

    private PublicFaqQuery query(String text) {
        return PublicFaqQuery.parse("리저브 공개 FAQ: " + text, help).orElseThrow();
    }

    @Test
    void publishedQuestionsAndExamplesResolveToTheirOwnSourceWithoutEmbeddings() {
        var missing = new ArrayList<String>();
        for (var article : help.articles()) {
            var questions = Stream.concat(Stream.of(article.q()), article.searchQuestions().stream()).toList();
            for (int i = 0; i < questions.size(); i++) {
                var question = questions.get(i);
                if (query(question).direct() != article || help.exactArticle(question).orElse(null) != article) {
                    missing.add(article.id() + "-" + i);
                }
            }
        }
        assertThat(missing).isEmpty();
        assertThat(query("제가 운영하는 가게는 어떻게 등록하나요? 제 계정 승인 상태도요").searchable()).isFalse();
        assertThat(query("제가 운영하는 가게는 어떻게 등록하나요?@").searchable()).isFalse();
        assertThat(query("다녀온 매장을 평가하고 싶어요. 리뷰도 수정할 수 있나요?").searchable()).isFalse();
    }

    @Test
    void onlyExplicitPublicHelpQuestionsAreSentToVectorSearch() {
        assertThat(query("다녀온 뒤 감상은 어디서 남기나요?").searchable()).isTrue();
        assertThat(PublicFaqQuery.parse("reserve 가게에 오늘 자리 있어요?", help)).isEmpty();
        assertThat(query("내 예약번호 42를 확인해줘").searchable()).isFalse();
        assertThat(query("가게 입점 조건? 예약 방법?").searchable()).isFalse();
        assertThat(query("리뷰 작성과 입점 신청 조건이 궁금해요").searchable()).isFalse();
        assertThat(PublicFaqQuery.coversDetails(PublicHelp.normalize("후기 작성 방법과 사업자 인증 절차"),
                help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow())).isFalse();
    }

    @Test
    void lexicalEvidenceBreaksASemanticNearTieButCannotOverrideWeakOrConflictingEvidence() {
        var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        var missing = help.exactArticle("원하는 가게가 없으면 어떻게 하나요?").orElseThrow();
        var withTopic = query("후기를 어디에 적을 수 있나요?");
        var withoutTopic = query("다녀온 소감은 어디에 남기나요?");
        var nearTie = List.of(new PublicFaqVectorIndex.Match(missing, 0.82), new PublicFaqVectorIndex.Match(review, 0.80));
        assertThat(PublicFaqVectorIndex.select(withTopic, nearTie)).contains(review);
        assertThat(PublicFaqVectorIndex.select(withoutTopic, nearTie)).isEmpty();
        assertThat(PublicFaqVectorIndex.select(withTopic, List.of(new PublicFaqVectorIndex.Match(missing, 0.94),
                new PublicFaqVectorIndex.Match(review, 0.73)))).isEmpty();
        assertThat(PublicFaqVectorIndex.select(withTopic, List.of(new PublicFaqVectorIndex.Match(review, 0.69)))).isEmpty();
        assertThat(PublicFaqVectorIndex.select(withoutTopic, List.of(new PublicFaqVectorIndex.Match(null, 0.99)))).isEmpty();
    }

    @Test
    void recoversAfterStartupWithoutEmbeddingOrPreparingMissingVectors() throws Exception {
        var client = mock(QdrantClient.class);
        var vectors = mock(QdrantVectorStore.class);
        var embeddings = new FixtureEmbeddings();
        var time = new AtomicLong();
        String collection = PublicFaqVectorIndex.COLLECTION;
        var index = new PublicFaqVectorIndex(client, collection, vectors, embeddings, help.articles(),
                "fixture-model", time::get);
        when(client.collectionExistsAsync(collection)).thenReturn(Futures.immediateFailedFuture(new IOException()))
                .thenReturn(Futures.immediateFuture(true));
        when(client.getCollectionInfoAsync(collection)).thenReturn(Futures.immediateFuture(CollectionInfo.newBuilder()
                .setConfig(CollectionConfig.newBuilder().setParams(CollectionParams.newBuilder()
                        .setVectorsConfig(VectorsConfig.newBuilder().setParams(VectorParams.newBuilder()
                                .setSize(PublicFaqVectorConfiguration.DIMENSIONS).setDistance(Distance.Cosine)))))
                .build()));
        when(client.retrieveAsync(eq(collection), anyList(), eq(false), eq(false), isNull()))
                .thenReturn(Futures.immediateFuture(List.of())).thenAnswer(call -> {
                    List<PointId> ids = call.getArgument(1);
                    return Futures.immediateFuture(ids.stream().map(id -> RetrievedPoint.newBuilder().setId(id).build()).toList());
                });

        assertThatThrownBy(() -> index.prepare(false)).isInstanceOf(ExecutionException.class);
        assertThat(index.recoverReadiness()).isFalse();
        verify(client).collectionExistsAsync(collection);
        time.set(Duration.ofMinutes(1).toNanos());
        assertThat(index.recoverReadiness()).isFalse();
        assertThat(index.recoverReadiness()).isFalse();
        verify(client, times(2)).collectionExistsAsync(collection);
        time.set(Duration.ofMinutes(2).toNanos());
        assertThat(index.recoverReadiness()).isTrue();
        assertThat(index.ready()).isTrue();
        assertThat(index.recoverReadiness()).isTrue();
        verify(client, times(3)).collectionExistsAsync(collection);
        verifyNoInteractions(vectors);
        assertThat(embeddings.calls).isZero();

        time.set(Duration.ofMinutes(10).toNanos());
        when(client.queryAsync(any(QueryPoints.class))).thenReturn(Futures.immediateFailedFuture(new IOException()));
        assertThatThrownBy(() -> index.find(query("다녀온 뒤 감상은 어디서 남기나요?"))).isInstanceOf(IllegalStateException.class);
        assertThat(index.ready()).isFalse();
        assertThat(index.find(query("후기를 어디에 적을 수 있나요?"))).isEmpty();
        assertThat(index.recoverReadiness()).isFalse();
        verify(client, times(3)).collectionExistsAsync(collection);

        time.set(Duration.ofMinutes(11).toNanos());
        assertThat(index.recoverReadiness()).isTrue();
        verify(client, times(4)).collectionExistsAsync(collection);
        var query = ArgumentCaptor.forClass(QueryPoints.class);
        verify(client).queryAsync(query.capture());
        var request = query.getValue();
        assertThat(request.getCollectionName()).isEqualTo(collection);
        assertThat(request.getLimit()).isEqualTo(6);
        assertThat(request.getFilter().getMust(0).getHasId().getHasIdCount()).isEqualTo(help.articles().size());
        assertThat(request.getWithPayload().getEnable()).isFalse();
        assertThat(request.getWithVectors().getEnable()).isFalse();
        verifyNoInteractions(vectors);
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_RAG_QDRANT_TEST", matches = "true")
    void indexesAndRetrievesOnlyCurrentPublicFaqFromQdrant() throws Exception {
        String collection = "reserve_public_faq_test_" + UUID.randomUUID();
        try (var client = PublicFaqVectorConfiguration.localClient(testPort())) {
            var embeddings = new FixtureEmbeddings();
            var vectors = PublicFaqVectorConfiguration.vectorStore(client, collection, embeddings);
            try {
                var index = new PublicFaqVectorIndex(client, collection, vectors, embeddings, help.articles(), "fixture-model", System::nanoTime);
                var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
                String question = "방문 후 감상을 남기려면?";

                assertThat(index.prepare(false)).isFalse();
                assertThat(index.ready()).isFalse();
                assertThat(embeddings.calls).isZero();
                assertThat(index.prepare(true)).isTrue();
                assertThat(index.prepare(true)).isFalse();
                assertThat(index.ready()).isTrue();
                assertThat(embeddings.calls).isEqualTo(1);
                assertThat(index.cached(question)).isEmpty();
                assertThat(index.find(query(question))).contains(review);
                assertThat(index.cached(question)).contains(review);
                assertThat(embeddings.calls).isEqualTo(2);
                assertThat(index.find(query("감상과 입점 모두"))).isEmpty();
                assertThat(index.find(query("날씨"))).isEmpty();

                var changed = new ArrayList<>(help.articles());
                var replacement = new PublicHelp.Article(review.id(), review.q(), "새 안내", review.keywords(),
                        review.searchQuestions(), review.subjects(), review.intents(), review.aliases());
                changed.set(changed.indexOf(review), replacement);
                var edited = new PublicFaqVectorIndex(client, collection, vectors, embeddings, changed.reversed(), "fixture-model", System::nanoTime);
                assertThat(edited.prepare(false)).isFalse();
                assertThat(edited.ready()).isFalse();
                assertThat(edited.find(query(question))).isEmpty();
                int beforeEdit = embeddings.texts;
                assertThat(edited.prepare(true)).isTrue();
                assertThat(embeddings.texts - beforeEdit).isEqualTo(1);
                assertThat(edited.find(query(question))).contains(replacement);
                assertThat(index.find(query(question))).contains(review);
                changed.remove(replacement);
                var removed = new PublicFaqVectorIndex(client, collection, vectors, embeddings, changed, "fixture-model", System::nanoTime);
                removed.prepare(false);
                assertThat(removed.ready()).isTrue();
                assertThat(removed.find(query(question))).isEmpty();
                var otherModel = new PublicFaqVectorIndex(client, collection, vectors, embeddings, changed, "different-model", System::nanoTime);
                otherModel.prepare(false);
                assertThat(otherModel.ready()).isFalse();
                assertThat(otherModel.find(query(question))).isEmpty();
            } finally {
                if (client.collectionExistsAsync(collection).get()) client.deleteCollectionAsync(collection).get();
            }
        }
    }

    private static Map<String, String> paraphrases() {
        var positives = new java.util.LinkedHashMap<>(Map.of(
                "가고 싶은 곳에 자리를 잡으려면 어떤 순서로 진행하나요?", "booking",
                "잡아 둔 일정을 철회할 수 있나요?", "cancel",
                "방문하기 전에 맡기는 돈은 어떤 방식으로 내나요?", "payment",
                "다녀온 곳에 대한 소감을 어디에 남길 수 있나요?", "review",
                "찾는 업체가 목록에 나오지 않을 때는 어디에 말하나요?", "missing-store",
                "신청한 자리가 받아들여지기까지 보통 얼마나 기다리나요?", "confirmation"));
        positives.putAll(Map.of(
                "다음 주에 갈 곳의 자리를 미리 잡고 싶어요", "booking",
                "약속한 방문 일정을 포기하려면 어느 화면에서 하나요?", "cancel",
                "방문 보증금은 어떤 수단으로 낼 수 있죠?", "payment",
                "체험을 마쳤는데 감상은 어디에 쓸 수 있죠?", "review",
                "자주 가는 업소가 목록에 안 보이면 어디에 알리죠?", "missing-store",
                "접수한 뒤 매장에서 수락될 때까지 며칠 정도 기다리나요?", "confirmation"));
        return positives;
    }

    private static List<String> unsupportedQueries() {
        return List.of("기프트카드를 합산하는 방법이 있나요?", "야외 테이블에서는 반려동물을 동반할 수 있나요?",
                "후기를 수정하는 방법은?", "내 예약번호 42 상태를 확인해줘", "리뷰 작성과 입점 신청 조건이 궁금해요",
                "예약 취소 시 위약금은 무조건 전액인가요?", "보증금을 무이자 할부로 낼 수 있나요?",
                "다녀온 소감에 동영상을 붙여도 되나요?", "우리 동네 반려견 미용실 전화번호가 뭐예요?",
                "예약을 취소하면 어느 날짜에 입금일이 잡히나요?", "리뷰를 지우려면 어디로 가요?", "가게 비밀번호가 궁금해요");
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY", matches = ".+")
    void localCpuAnswersPublishedParaphrasesAndRejectsUnsupportedQuestions() throws Exception {
        var directory = Path.of(System.getenv("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY"));
        var script = Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath();
        try (var worker = new LocalStoreEmbeddingWorker(new ObjectMapper(), directory, script)) {
            var index = new PublicFaqVectorIndex(worker, help, System::nanoTime);
            assertThat(index.prepare(false)).isTrue();
            var questions = paraphrases();
            questions.put("점주 입장에서 새 매장을 올릴 때 필요한 절차는?", "store-registration");
            questions.put("내 가게에서 예약을 받으려면 처음 어떻게 등록하죠?", "store-registration");
            questions.forEach((text, expected) -> {
                var query = query(text);
                assertThat(query.direct()).isNull();
                assertThat(index.find(query).map(PublicHelp.Article::id)).as(expected).contains(expected);
            });
            for (var question : unsupportedQueries()) assertThat(index.find(query(question))).isEmpty();
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_RAG_OPENAI_EVAL", matches = "true")
    void publishedFaqParaphrasesAndUnanswerableQuestionsWithTheRealModel() throws Exception {
        String model = PublicFaqVectorConfiguration.DEFAULT_MODEL;
        var embeddings = PublicFaqVectorConfiguration.embeddings(model, System.getenv("OPENAI_API_KEY"));
        String collection = PublicFaqVectorIndex.COLLECTION;
        try (var client = PublicFaqVectorConfiguration.localClient(testPort())) {
            var queryEmbeddings = spy(embeddings);
            var index = new PublicFaqVectorIndex(client, collection,
                    PublicFaqVectorConfiguration.vectorStore(client, collection, queryEmbeddings), queryEmbeddings,
                    help.articles(), model, System::nanoTime);
            index.prepare(false);
            assertThat(index.ready()).as("Current published FAQ must already be indexed").isTrue();
            var positives = paraphrases();
            var negatives = unsupportedQueries();
            // 첫 질문은 일반 단건 호출을 거치고, 나머지 공개 평가 문장은 같은 모델에 묶어서 보내요.
            var texts = Stream.concat(positives.keySet().stream().sorted(), negatives.stream())
                    .map(this::query).filter(q -> q.searchable() && q.direct() == null)
                    .map(PublicFaqQuery::text).distinct().skip(1).toList();
            var batch = embeddings.embed(texts);
            assertThat(batch).hasSameSizeAs(texts);
            for (int i = 0; i < texts.size(); i++) doReturn(batch.get(i)).when(queryEmbeddings).embed(texts.get(i));
            var misses = new ArrayList<String>();
            positives.forEach((text, id) -> {
                var query = query(text);
                if (query.direct() != null || !index.find(query).map(PublicHelp.Article::id).equals(Optional.of(id))) misses.add(id);
            });
            var falseAnswers = negatives.stream()
                    .filter(text -> index.find(query(text)).isPresent()).toList();
            org.junit.jupiter.api.Assertions.assertAll(
                    () -> assertThat(misses).as("Incorrect or unanswered public FAQ paraphrases").isEmpty(),
                    () -> assertThat(falseAnswers).as("Unsupported questions answered").isEmpty());
        }
    }

    private static final class FixtureEmbeddings implements EmbeddingModel {
        private int calls;
        private int texts;

        @Override
        public EmbeddingResponse call(EmbeddingRequest request) {
            calls++;
            var texts = request.getInstructions();
            this.texts += texts.size();
            return new EmbeddingResponse(IntStream.range(0, texts.size())
                    .mapToObj(i -> new Embedding(vector(texts.get(i)), i)).toList());
        }

        @Override public float[] embed(Document document) { return vector(document.getText()); }

        @Override public int dimensions() { return 1536; }

        private static float[] vector(String text) {
            float[] result = new float[1536];
            boolean review = text.contains("리뷰는 언제") || text.contains("감상");
            boolean missing = text.contains("가게가 없으면") || text.contains("입점");
            if (review) result[0] = 1;
            if (missing) result[1] = 1;
            if (!review && !missing) result[text.equals("날씨") ? 3 : 2] = 1;
            return result;
        }
    }
}
