package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.openfeature.sdk.FeatureProvider;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class LocalFaqRuntimeTest {
    private final PublicHelp help = new PublicHelp(new ObjectMapper());
    private final PublicHelp.Article review = help.exactArticle("리뷰는 언제 작성할 수 있나요?").orElseThrow();
    private final PublicFaqQuery question = query("방문 후기 남기는 화면이 어딘가요?");

    @Test
    void readsLocalFlagsWithoutAUserOrGlobalProvider() {
        var environment = new MockEnvironment();
        assertThat(LocalFaqFeatures.load(environment)).isEqualTo(new LocalFaqFeatures(true, true, false));
        environment.setProperty("reserve.rag.faq-local-hybrid", "false");
        environment.setProperty("reserve.rag.faq-local-cache", "false");
        environment.setProperty("reserve.rag.faq-local-qdrant", "true");
        assertThat(LocalFaqFeatures.load(environment)).isEqualTo(new LocalFaqFeatures(false, false, true));
        environment.setProperty("reserve.rag.faq-local-cache", "malformed");
        assertThat(LocalFaqFeatures.load(environment)).isEqualTo(LocalFaqFeatures.BASIC);
    }

    @Test
    void flagFailureStaysOnDeviceWithoutQdrantOrTheAnswerCache() throws Exception {
        var provider = mock(FeatureProvider.class);
        doThrow(new IllegalStateException("Provider unavailable")).when(provider).initialize(any());
        var fallback = LocalFaqFeatures.read(provider);
        assertThat(fallback).isEqualTo(LocalFaqFeatures.BASIC);
        var qdrant = mock(LocalFaqQdrant.class);
        var index = new PublicFaqVectorIndex(worker(), help, qdrant, fallback, System::nanoTime);
        assertThat(index.onDevice()).isTrue();
        assertThat(index.prepare(false)).isTrue();
        assertThat(index.find(question)).contains(review);
        assertThat(index.cached(question.text())).isEmpty();
        verifyNoInteractions(qdrant);
    }

    @Test
    void answerCacheExpiresAndIsDiscardedOnReindex() throws Exception {
        var now = new AtomicLong();
        var index = new PublicFaqVectorIndex(worker(), help, now::get);
        index.prepare(false);
        assertThat(index.find(question)).contains(review);
        assertThat(index.cached(question.text())).contains(review);
        now.addAndGet(Duration.ofMinutes(10).toNanos());
        assertThat(index.cached(question.text())).isEmpty();
        assertThat(index.find(question)).contains(review);
        assertThat(index.prepare(true)).isTrue();
        assertThat(index.cached(question.text())).isEmpty();
    }

    @Test
    void aFailedReplacementRetainsThePublishedAnswerAndResumesWithoutResettingTheCacheEarly() throws Exception {
        var worker = worker();
        var index = new PublicFaqVectorIndex(worker, help, System::nanoTime);
        assertThat(index.prepare(false)).isTrue();
        assertThat(index.find(question)).contains(review);
        var entered = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        doAnswer(call -> {
            entered.countDown();
            if (!finish.await(5, TimeUnit.SECONDS)) throw new AssertionError("Blocked FAQ build");
            throw new IllegalStateException("Synthetic worker failure");
        }).when(worker).embed(anyList());
        var replacement = new FutureTask<>(() -> index.prepare(true));
        Thread.ofVirtual().start(replacement);
        try {
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(index.ready()).isTrue();
            assertThat(index.cached(question.text())).contains(review);
        } finally {
            finish.countDown();
        }
        assertThatThrownBy(() -> replacement.get(5, TimeUnit.SECONDS)).hasCauseInstanceOf(IllegalStateException.class);
        assertThat(index.ready()).isTrue();
        assertThat(index.cached(question.text())).contains(review);
        stubVectors(worker);
        assertThat(index.find(question)).contains(review);
        assertThat(index.prepare(false)).isTrue();
        assertThat(index.cached(question.text())).isEmpty();
        assertThat(index.prepare(false)).isFalse();
    }

    @Test
    void aNewEditionCannotReceiveAnOldArticleOrAnUnsupportedQuestion() {
        var updated = new PublicHelp.Article(review.id(), review.q(), "새로운 공개 안내", review.keywords(),
                review.searchQuestions(), review.subjects(), review.intents(), review.aliases());
        assertThat(LocalPublicFaqVectors.version(updated, updated.q()))
                .isNotEqualTo(LocalPublicFaqVectors.version(review, review.q()));
        var cache = new LocalFaqCache(List.of(review), System::nanoTime);
        cache.put(question, updated);
        assertThat(cache.find(question.text())).isEmpty();
        var rejected = query("내 예약번호 1234");
        cache.put(rejected, review);
        assertThat(cache.find(rejected.text())).isEmpty();
        cache.put(question, review);
        assertThat(cache.find(question.text())).contains(review);
        assertThat(new LocalFaqCache(List.of(updated), System::nanoTime).find(question.text())).isEmpty();
    }

    private PublicFaqQuery query(String text) {
        return PublicFaqQuery.parse("리저브 공개 FAQ: " + text, help).orElseThrow();
    }

    private LocalStoreEmbeddingWorker worker() {
        var worker = mock(LocalStoreEmbeddingWorker.class);
        when(worker.dimensions()).thenReturn(768);
        stubVectors(worker);
        return worker;
    }

    private void stubVectors(LocalStoreEmbeddingWorker worker) {
        doAnswer(call -> call.<List<String>>getArgument(0)
                .stream().map(text -> {
                    int index = review.q().equals(text) || question.text().equals(text) ? 0 : 1;
                    float[] values = new float[768];
                    values[index] = values[index + 384] = 1;
                    return values;
                }).toList()).when(worker).embed(anyList());
    }
}
