package kr.it.reserve.assistant;

import org.springframework.batch.infrastructure.item.ExecutionContext;
import org.springframework.batch.infrastructure.repeat.RepeatStatus;
import org.springframework.batch.infrastructure.repeat.support.RepeatTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static kr.it.reserve.assistant.LocalPublicFaqVectors.Example;

/** 준비 잠금 안에서 같은 공개 발행본의 검증된 묶음만 재사용해요. 앱을 다시 시작하면 처음부터 읽어요. */
final class LocalFaqIndexBatch {
    private record Input(int article, String version, String text) {}
    private record Work(List<Input> inputs, ExecutionContext checkpoint, List<Example> complete) {}
    private Work pending;

    boolean pending() { return pending != null; }

    void reset() { pending = null; }

    List<Example> build(LocalStoreEmbeddingWorker worker, List<PublicHelp.Article> articles) {
        var inputs = IntStream.range(0, articles.size()).boxed().flatMap(index -> {
            var article = articles.get(index);
            return Stream.concat(Stream.of(article.q()), article.searchQuestions().stream()).distinct()
                    .map(text -> new Input(index, LocalPublicFaqVectors.version(article, text), text));
        }).toList();
        if (pending == null || !pending.inputs().equals(inputs)) {
            pending = new Work(inputs, new ExecutionContext(), new ArrayList<>(inputs.size()));
        }
        var work = pending;
        new RepeatTemplate().iterate(context -> {
            checkRunning();
            int start = work.checkpoint().getInt("next", 0);
            if (start == inputs.size()) return RepeatStatus.FINISHED;
            int end = Math.min(start + LocalStoreEmbeddingWorker.MAX_BATCH, inputs.size());
            var texts = inputs.subList(start, end).stream().map(Input::text).toList();
            var vectors = LocalEmbeddingVectors.embed(worker, texts);
            checkRunning();
            for (int i = start; i < end; i++) {
                var input = inputs.get(i);
                work.complete().add(new Example(input.article(), input.version(), vectors.get(i - start)));
            }
            work.checkpoint().putInt("next", end);
            return RepeatStatus.continueIf(end < inputs.size());
        });
        checkRunning();
        if (work.complete().size() != inputs.size()) throw new IllegalStateException("Incomplete public FAQ index");
        return List.copyOf(work.complete());
    }

    static void checkRunning() {
        if (Thread.currentThread().isInterrupted()) throw new CancellationException("Local FAQ indexing interrupted");
    }
}
