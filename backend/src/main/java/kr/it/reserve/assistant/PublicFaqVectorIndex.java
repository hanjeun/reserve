package kr.it.reserve.assistant;

import io.qdrant.client.QdrantClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.vectorstore.qdrant.QdrantVectorStore;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongSupplier;

final class PublicFaqVectorIndex {
    static final String COLLECTION = "reserve_public_faq";
    private static final Logger LOG = LoggerFactory.getLogger(PublicFaqVectorIndex.class);
    private static final long RETRY_NANOS = Duration.ofMinutes(1).toNanos();
    private static final int CACHE_SIZE = 128;
    static final int CANDIDATES = 6;
    private static final double MIN_SCORE = 0.70;
    private static final double MIN_LEAD = 0.08;
    private static final double MIN_CORROBORATED_SCORE = 0.25;
    private static final double MAX_CORROBORATED_GAP = 0.16;
    private final Source source;
    private final LongSupplier nanoTime;
    private final ReentrantLock prepareLock = new ReentrantLock();
    private volatile long nextProbeNanos;
    private volatile boolean ready;
    private final Map<String, PublicHelp.Article> answers = Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, PublicHelp.Article> eldest) { return size() > CACHE_SIZE; }
    });

    record Prepared(boolean ready, boolean changed) {}

    interface Source {
        Prepared prepare(boolean reindex) throws Exception;
        Optional<PublicHelp.Article> find(PublicFaqQuery question) throws InterruptedException, ExecutionException;
    }

    PublicFaqVectorIndex(QdrantClient client, String collection, QdrantVectorStore vectors, EmbeddingModel embeddings,
                         List<PublicHelp.Article> corpus, String embeddingModel, LongSupplier nanoTime) {
        this(new QdrantPublicFaqVectors(client, collection, vectors, embeddings, corpus, embeddingModel), nanoTime);
    }

    PublicFaqVectorIndex(LocalStoreEmbeddingWorker worker, PublicHelp help, LongSupplier nanoTime) {
        this(worker, help, null, nanoTime);
    }

    PublicFaqVectorIndex(LocalStoreEmbeddingWorker worker, PublicHelp help, LocalFaqQdrant qdrant, LongSupplier nanoTime) {
        this(worker, help, qdrant, new LocalFaqFeatures(true, true, qdrant != null), nanoTime);
    }

    PublicFaqVectorIndex(LocalStoreEmbeddingWorker worker, PublicHelp help, LocalFaqQdrant qdrant,
                         LocalFaqFeatures features, LongSupplier nanoTime) {
        this(new LocalPublicFaqVectors(worker, help, qdrant, features, nanoTime), nanoTime);
    }

    private PublicFaqVectorIndex(Source source, LongSupplier nanoTime) {
        this.source = source;
        this.nanoTime = nanoTime;
        nextProbeNanos = nanoTime.getAsLong();
    }

    boolean onDevice() { return source instanceof LocalPublicFaqVectors; }

    boolean prepare(boolean reindex) throws Exception {
        prepareLock.lockInterruptibly();
        try {
            return prepareVectors(reindex);
        } finally {
            nextProbeNanos = nanoTime.getAsLong() + RETRY_NANOS;
            prepareLock.unlock();
        }
    }

    boolean recoverReadiness() {
        if (ready) return true;
        if (nanoTime.getAsLong() - nextProbeNanos < 0 || !prepareLock.tryLock()) return false;
        try {
            if (ready || nanoTime.getAsLong() - nextProbeNanos < 0) return ready;
            // 운영은 발행본만 대조하고 로컬은 공개 자료로만 복구해요.
            prepareVectors(false);
            if (ready) LOG.info("Public FAQ vector index ready after recovery");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (Exception failure) {
            LOG.warn("Public FAQ vector readiness check failed: type={}", failure.getClass().getSimpleName());
        } finally {
            nextProbeNanos = nanoTime.getAsLong() + RETRY_NANOS;
            prepareLock.unlock();
        }
        return ready;
    }

    private boolean prepareVectors(boolean reindex) throws Exception {
        // 로컬은 새 발행본이 완성될 때까지 기존 검색과 캐시를 유지해요.
        if (!onDevice()) ready = false;
        var prepared = source.prepare(reindex);
        ready = prepared.ready();
        return prepared.changed();
    }

    boolean ready() { return ready; }

    Optional<PublicHelp.Article> cached(String question) {
        if (source instanceof LocalPublicFaqVectors local) return local.cached(question);
        return Optional.ofNullable(answers.get(documentId(question)));
    }

    Optional<PublicHelp.Article> find(PublicFaqQuery question) {
        if (!ready || !question.searchable()) return Optional.empty();
        Optional<PublicHelp.Article> answer;
        try {
            answer = source.find(question);
        } catch (InterruptedException | ExecutionException | RuntimeException failure) {
            if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
            // 다음 질문의 임베딩은 기존 벡터를 다시 확인한 뒤에만 요청한다.
            nextProbeNanos = nanoTime.getAsLong() + RETRY_NANOS;
            ready = false;
            throw new IllegalStateException("Public FAQ retrieval failed", failure);
        }
        if (!onDevice()) answer.ifPresent(article -> answers.put(documentId(question.text()), article));
        return answer;
    }

    record Match(PublicHelp.Article article, double score) {}

    static Optional<PublicHelp.Article> groundedAnswer(PublicFaqQuery question, List<Match> matches, Collection<PublicHelp.Article> corpus) {
        String normalized = PublicHelp.normalize(question.text());
        var topics = corpus.stream().filter(article -> article.describesIntent(normalized)).limit(2).toList();
        if (topics.isEmpty()) return select(question, matches);
        if (topics.size() != 1 || matches.isEmpty()) return Optional.empty();
        var topic = topics.getFirst();
        if ((question.topic() != null && !question.topic().equals(topic)) || !question.covers(topic)) return Optional.empty();
        double best = matches.getFirst().score();
        // 주제와 질문 의도가 한 원문을 가리켜도 의미 검색에서 크게 어긋나면 보류해요.
        return matches.stream().filter(hit -> topic.equals(hit.article()) && hit.score() >= MIN_CORROBORATED_SCORE
                && best - hit.score() <= MAX_CORROBORATED_GAP).map(Match::article).findFirst();
    }

    static Optional<PublicHelp.Article> select(PublicFaqQuery question, List<Match> matches) {
        if (matches.isEmpty() || matches.stream().anyMatch(hit -> hit.article() == null)) return Optional.empty();
        var first = matches.getFirst();
        double best = first.score();
        if (best < MIN_SCORE) return Optional.empty();
        Optional<PublicHelp.Article> selected;
        if (question.topic() == null) {
            double second = matches.size() > 1 ? matches.get(1).score() : 0.0;
            if (best - second < MIN_LEAD) return Optional.empty();
            selected = Optional.of(first.article());
        } else {
            // 표제어가 가리키는 원문은 의미 검색에서도 상위권에 들어야 한다.
            selected = matches.stream().filter(hit -> hit.score() >= MIN_SCORE && best - hit.score() < MIN_LEAD)
                    .map(Match::article).filter(question.topic()::equals).findFirst();
        }
        return selected.filter(question::covers);
    }

    static String documentId(String content) {
        return UUID.nameUUIDFromBytes(content.getBytes(StandardCharsets.UTF_8)).toString();
    }
}
