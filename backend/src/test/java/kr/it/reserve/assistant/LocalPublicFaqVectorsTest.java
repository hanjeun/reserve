package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.qdrant.client.QdrantClient;
import org.junit.jupiter.api.Test;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class LocalPublicFaqVectorsTest {
    private final PublicHelp help = new PublicHelp(new ObjectMapper());
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(LocalStoreEmbeddingConfiguration.class, PublicFaqVectorConfiguration.class)
            .withBean(ObjectMapper.class, ObjectMapper::new)
            .withPropertyValues("reserve.ai.enabled=true", "reserve.ai.offline-only=true",
                    "reserve.rag.enabled=true", "reserve.rag.reindex=true");

    @Test
    void offlineModeExcludesExternalEmbeddingsAndBootsWithoutModelFiles() {
        context.withPropertyValues("spring.profiles.active=local", "reserve.rag.store-local-directory=build/no-local-model")
                .run(app -> {
                    assertThat(app).doesNotHaveBean(QdrantClient.class).doesNotHaveBean(StoreAiSemanticSearch.class);
                    var index = app.getBean(PublicFaqVectorIndex.class);
                    assertThat(index.onDevice()).isTrue();
                    app.getBean(ApplicationRunner.class).run(new DefaultApplicationArguments());
                    assertThat(index.ready()).isFalse();
                    assertThat(index.find(query("방문 후기 남기는 화면이 어딘가요?"))).isEmpty();
                    assertThat(query("예약은 어떻게 하나요?").direct().id()).isEqualTo("booking");
                });
    }

    @Test
    void localFaqSharesOneWorkerOnlyWhenEnabledAndNeverLoadsInProduction() {
        context.withPropertyValues("spring.profiles.active=local", "reserve.rag.store-local=true")
                .run(app -> {
                    assertThat(app).hasSingleBean(LocalStoreEmbeddingWorker.class).doesNotHaveBean(QdrantClient.class);
                    assertThat(app.getBean(PublicFaqVectorIndex.class).onDevice()).isTrue();
                    assertThat(app.getBean(StoreAiSemanticSearch.class).onDevice()).isTrue();
                });
        context.withPropertyValues("spring.profiles.active=local", "reserve.rag.faq-local=false")
                .run(app -> assertThat(app).doesNotHaveBean(PublicFaqVectorIndex.class)
                        .doesNotHaveBean(LocalStoreEmbeddingWorker.class).doesNotHaveBean(QdrantClient.class));
        for (String profile : List.of("prod", "blue", "green", "local,green")) {
            context.withPropertyValues("spring.profiles.active=" + profile, "reserve.rag.faq-local=true",
                    "reserve.rag.store-local=true")
                    .run(app -> assertThat(app).doesNotHaveBean(LocalStoreEmbeddingWorker.class)
                            .doesNotHaveBean(PublicFaqVectorIndex.class).doesNotHaveBean(StoreAiSemanticSearch.class));
        }
    }

    @Test
    void localEvidenceStaysWithinThePublishedCorpusAndChecksBothModels() throws Exception {
        var worker = mock(LocalStoreEmbeddingWorker.class);
        var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        String question = "방문 후기 남기는 화면이 어딘가요?";
        when(worker.dimensions()).thenReturn(LocalStoreEmbeddingWorker.MODEL_DIMENSIONS * 2);
        when(worker.embed(anyList())).thenAnswer(call -> {
            List<String> texts = call.getArgument(0);
            assertThat(texts).hasSizeBetween(1, LocalStoreEmbeddingWorker.MAX_BATCH);
            return texts.stream().map(text -> pair(question.equals(text) || review.q().equals(text)
                    || review.searchQuestions().contains(text) ? 0 : 1)).toList();
        });
        var index = new PublicFaqVectorIndex(worker, help, System::nanoTime);
        assertThat(index.prepare(false)).isTrue();
        assertThat(index.prepare(false)).isFalse();
        clearInvocations(worker);
        for (String rejected : List.of("리뷰 작성하고 쿠폰도 받을 수 있나요?", "내 예약번호 1234", "받은 메시지 원문",
                "예약 취소 위약금 기준", "메신저 배경을 민트로 바꿔 줘", "오늘 날씨는 어때요?")) {
            assertThat(index.find(query(rejected))).isEmpty();
            assertThat(index.cached(rejected)).isEmpty();
        }
        verifyNoInteractions(worker);
        assertThat(index.find(query(question))).contains(review);
        assertThat(index.cached(question)).contains(review);
        assertThat(index.find(query("매장 후기를 누구에게 남길 수 있나요?"))).isEmpty();
        assertThat(new PublicFaqVectorIndex(worker, help, System::nanoTime).cached(question)).isEmpty();
    }

    @Test
    void normalizesOnlyPublishedSynonymsForSupportedQuestionsAndStillChecksBothEmbeddings() throws Exception {
        var worker = mock(LocalStoreEmbeddingWorker.class);
        var review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
        var texts = new java.util.ArrayList<String>();
        when(worker.dimensions()).thenReturn(LocalStoreEmbeddingWorker.MODEL_DIMENSIONS * 2);
        when(worker.embed(anyList())).thenAnswer(call -> {
            List<String> batch = call.getArgument(0);
            texts.addAll(batch);
            return batch.stream().map(text -> pair(text.equals(review.q()) || review.searchQuestions().contains(text)
                    || text.equals("카페 리뷰는 어느 화면에서 작성해요?") ? 0 : 1)).toList();
        });
        var index = new PublicFaqVectorIndex(worker, help, System::nanoTime);
        assertThat(index.prepare(false)).isTrue();
        texts.clear();
        assertThat(index.find(query("카페 후기는 어느 화면에서 작성해요?"))).contains(review);
        assertThat(index.find(query("공방 후기는 언제 작성해요?"))).isEmpty();
        assertThat(index.find(query("후기를 누구에게 남겨요?"))).isEmpty();
        assertThat(index.find(query("후기를 어디서 익명으로 남길 수 있나요?"))).isEmpty();
        assertThat(index.find(query("어디서 후기를 쓰는지 내 예약 내역 보여줘"))).isEmpty();
        assertThat(texts).containsExactly("카페 리뷰는 어느 화면에서 작성해요?", "공방 리뷰는 언제 작성해요?", "후기를 누구에게 남겨요?");
    }

    @Test
    void invalidDimensionsOrOneFailedModelCannotPublishAPartialIndex() throws Exception {
        var worker = mock(LocalStoreEmbeddingWorker.class);
        var now = new AtomicLong();
        var index = new PublicFaqVectorIndex(worker, help, now::get);
        when(worker.dimensions()).thenReturn(PublicFaqVectorConfiguration.DIMENSIONS);
        assertThatThrownBy(() -> index.prepare(false)).isInstanceOf(IllegalStateException.class);
        assertThat(index.ready()).isFalse();

        when(worker.dimensions()).thenReturn(LocalStoreEmbeddingWorker.MODEL_DIMENSIONS * 2);
        var emptyHalf = pair(0);
        emptyHalf[0] = 0;
        when(worker.embed(anyList())).thenAnswer(call ->
                call.<List<String>>getArgument(0).stream().map(text -> emptyHalf).toList());
        assertThatThrownBy(() -> index.prepare(false)).isInstanceOf(IllegalStateException.class);
        assertThat(index.ready()).isFalse();
        assertThat(index.recoverReadiness()).isFalse();

        when(worker.embed(anyList())).thenAnswer(call ->
                call.<List<String>>getArgument(0).stream().map(text -> pair(0)).toList());
        now.set(Duration.ofMinutes(1).toNanos());
        assertThat(index.recoverReadiness()).isTrue();
    }

    private PublicFaqQuery query(String text) {
        return PublicFaqQuery.parse("리저브 공개 FAQ: " + text, help).orElseThrow();
    }

    private static float[] pair(int column) {
        float[] vector = new float[LocalStoreEmbeddingWorker.MODEL_DIMENSIONS * 2];
        vector[column] = 1;
        vector[LocalStoreEmbeddingWorker.MODEL_DIMENSIONS + column] = 1;
        return vector;
    }
}
