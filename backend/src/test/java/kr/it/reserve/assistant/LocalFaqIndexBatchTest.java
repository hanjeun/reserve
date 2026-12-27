package kr.it.reserve.assistant;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.stream.IntStream;

import static kr.it.reserve.assistant.LocalStoreEmbeddingWorker.MAX_BATCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class LocalFaqIndexBatchTest {
    private final LocalStoreEmbeddingWorker worker = mock(LocalStoreEmbeddingWorker.class);
    private final LocalFaqIndexBatch batch = new LocalFaqIndexBatch();
    private final List<String> firstTexts = new ArrayList<>();
    private final List<PublicHelp.Article> articles = edition("공개 안내");
    private boolean cancel;

    private List<PublicHelp.Article> edition(String answer) {
        return IntStream.rangeClosed(0, MAX_BATCH).mapToObj(i -> new PublicHelp.Article("article-" + i,
                "공개 예문 " + i, answer, List.of(), List.of(), List.of(), List.of(), List.of())).toList();
    }

    @BeforeEach
    void setup() {
        when(worker.dimensions()).thenReturn(768);
        when(worker.embed(anyList())).thenAnswer(call -> {
            List<String> texts = call.getArgument(0);
            firstTexts.add(texts.getFirst());
            float[] vector = new float[768];
            vector[0] = 1;
            if (firstTexts.size() == 2 && cancel) Thread.currentThread().interrupt();
            if (firstTexts.size() != 2 || cancel) vector[384] = 1;
            return texts.stream().map(text -> vector).toList();
        });
    }

    @Test
    void resumesOnlyAtTheLastValidatedBatchAndClearsAfterPublication() {
        assertThatThrownBy(() -> batch.build(worker, articles)).isInstanceOf(IllegalStateException.class);
        assertThat(batch.pending()).isTrue();
        var resumed = batch.build(worker, articles);
        assertThat(resumed).extracting(LocalPublicFaqVectors.Example::article)
                .containsExactlyElementsOf(IntStream.rangeClosed(0, MAX_BATCH).boxed().toList());
        assertThat(batch.build(worker, articles)).isEqualTo(resumed);
        assertThat(firstTexts).containsExactly("공개 예문 0", "공개 예문 " + MAX_BATCH, "공개 예문 " + MAX_BATCH);
        batch.reset();
        assertThat(batch.pending()).isFalse();
        assertThat(batch.build(worker, articles)).hasSize(articles.size());
        assertThat(firstTexts).hasSize(5);
    }

    @Test
    void anEditionChangeInvalidatesEverySavedPosition() {
        assertThatThrownBy(() -> batch.build(worker, articles)).isInstanceOf(IllegalStateException.class);
        var updated = edition("새 공개 안내");
        var next = batch.build(worker, updated);
        assertThat(next.getFirst().version()).isEqualTo(LocalPublicFaqVectors.version(updated.getFirst(), updated.getFirst().q()));
        assertThat(firstTexts).containsExactly("공개 예문 0", "공개 예문 " + MAX_BATCH, "공개 예문 0", "공개 예문 " + MAX_BATCH);
    }

    @Test
    void cancellationPreservesTheInterruptAndRepeatsTheIncompleteChunk() {
        cancel = true;
        try {
            assertThatThrownBy(() -> batch.build(worker, articles)).isInstanceOf(CancellationException.class);
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
        assertThat(batch.build(worker, articles)).hasSize(articles.size());
        assertThat(firstTexts).containsExactly("공개 예문 0", "공개 예문 " + MAX_BATCH, "공개 예문 " + MAX_BATCH);
    }
}
