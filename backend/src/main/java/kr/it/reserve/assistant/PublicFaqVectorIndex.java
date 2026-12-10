package kr.it.reserve.assistant;

import io.qdrant.client.ConditionFactory;
import io.qdrant.client.PointIdFactory;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QueryFactory;
import io.qdrant.client.WithPayloadSelectorFactory;
import io.qdrant.client.WithVectorsSelectorFactory;
import io.qdrant.client.grpc.Collections.Distance;
import io.qdrant.client.grpc.Common.Filter;
import io.qdrant.client.grpc.Common.PointId;
import io.qdrant.client.grpc.Points.QueryPoints;
import io.qdrant.client.grpc.Points.ScoredPoint;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongSupplier;
import java.util.stream.Collectors;

final class PublicFaqVectorIndex {
    static final String COLLECTION = "reserve_public_faq";
    private static final Logger LOG = LoggerFactory.getLogger(PublicFaqVectorIndex.class);
    private static final String VERSION = "faq_version";
    private static final long RETRY_NANOS = Duration.ofMinutes(1).toNanos();
    private static final int CACHE_SIZE = 128;
    static final int CANDIDATES = 6;
    private static final double MIN_SCORE = 0.70;
    private static final double MIN_LEAD = 0.08;
    private static final double MIN_CORROBORATED_SCORE = 0.25;
    private static final double MAX_CORROBORATED_GAP = 0.16;
    private final QdrantClient client;
    private final String collection;
    private final QdrantVectorStore vectors;
    private final EmbeddingModel embeddings;
    private final List<Document> documents;
    private final Map<String, PublicHelp.Article> articles;
    private final List<PointId> currentIds;
    private final Filter currentVersions;
    private final LongSupplier nanoTime;
    private final ReentrantLock prepareLock = new ReentrantLock();
    private volatile long nextProbeNanos;
    private volatile boolean ready;
    private final Map<String, PublicHelp.Article> answers = Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, PublicHelp.Article> eldest) { return size() > CACHE_SIZE; }
    });

    PublicFaqVectorIndex(QdrantClient client, String collection, QdrantVectorStore vectors, EmbeddingModel embeddings,
                         List<PublicHelp.Article> corpus, String embeddingModel, LongSupplier nanoTime) {
        this.client = client;
        this.collection = collection;
        this.vectors = vectors;
        this.embeddings = embeddings;
        this.nanoTime = nanoTime;
        nextProbeNanos = nanoTime.getAsLong();
        var versions = new LinkedHashMap<String, PublicHelp.Article>();
        documents = corpus.stream().map(article -> {
            String text = article.searchText();
            String version = documentId(embeddingModel + "\n" + article.id() + "\n" + text);
            versions.put(version, article);
            return new Document(version, text, Map.of(VERSION, version, "faq_id", article.id(),
                    "embedding_model", embeddingModel, "source", PublicHelp.SOURCE));
        }).toList();
        articles = Map.copyOf(versions);
        currentIds = versions.keySet().stream().map(id -> PointIdFactory.id(UUID.fromString(id))).toList();
        currentVersions = Filter.newBuilder().addMust(ConditionFactory.hasId(currentIds)).build();
    }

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
            // 장애 복구는 현재 발행본만 대조하며 벡터를 새로 만들지 않는다.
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
        ready = false;
        if (documents.isEmpty()) return false;
        if (reindex) vectors.afterPropertiesSet();
        else if (!client.collectionExistsAsync(collection).get()) return false;
        var params = client.getCollectionInfoAsync(collection).get().getConfig().getParams().getVectorsConfig().getParams();
        if (params.getSize() != PublicFaqVectorConfiguration.DIMENSIONS || params.getDistance() != Distance.Cosine) {
            throw new IllegalStateException("Public FAQ collection requires matching cosine vectors");
        }
        var existing = storedIds(client, collection, currentIds);
        var missing = documents.stream().filter(document -> !existing.contains(document.getId())).toList();
        if (missing.isEmpty()) {
            ready = true;
            return false;
        }
        if (!reindex) return false;
        vectors.add(missing);
        ready = storedIds(client, collection, currentIds).containsAll(articles.keySet());
        return ready;
    }

    private static Set<String> storedIds(QdrantClient client, String collection, List<PointId> ids)
            throws InterruptedException, ExecutionException {
        return client.retrieveAsync(collection, ids, false, false, null).get().stream()
                .map(point -> point.getId().getUuid()).collect(Collectors.toSet());
    }

    boolean ready() { return ready; }

    Optional<PublicHelp.Article> cached(String question) {
        return Optional.ofNullable(answers.get(documentId(question)));
    }

    Optional<PublicHelp.Article> find(PublicFaqQuery question) {
        if (!ready || !question.searchable()) return Optional.empty();
        List<ScoredPoint> matches;
        try {
            // 문서 본문은 발행본에서 읽으므로 응답에는 ID와 점수만 필요하다.
            var request = QueryPoints.newBuilder().setCollectionName(collection)
                    .setQuery(QueryFactory.nearest(embeddings.embed(question.text())))
                    .setFilter(currentVersions).setLimit(CANDIDATES)
                    .setWithPayload(WithPayloadSelectorFactory.enable(false))
                    .setWithVectors(WithVectorsSelectorFactory.enable(false)).build();
            matches = client.queryAsync(request).get();
        } catch (InterruptedException | ExecutionException | RuntimeException failure) {
            if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
            // 다음 질문의 임베딩은 기존 벡터를 다시 확인한 뒤에만 요청한다.
            nextProbeNanos = nanoTime.getAsLong() + RETRY_NANOS;
            ready = false;
            throw new IllegalStateException("Public FAQ retrieval failed", failure);
        }
        var candidates = matches.stream()
                .map(hit -> new Match(articles.get(hit.getId().getUuid()), Float.isFinite(hit.getScore()) ? hit.getScore() : 0))
                .toList();
        var answer = groundedAnswer(question, candidates, articles.values());
        answer.ifPresent(article -> answers.put(documentId(question.text()), article));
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

    private static String documentId(String content) {
        return UUID.nameUUIDFromBytes(content.getBytes(StandardCharsets.UTF_8)).toString();
    }
}
