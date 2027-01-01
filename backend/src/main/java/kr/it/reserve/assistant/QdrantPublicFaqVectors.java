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
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.vectorstore.qdrant.QdrantVectorStore;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.stream.Collectors;

import static kr.it.reserve.assistant.PublicFaqVectorIndex.*;

final class QdrantPublicFaqVectors implements PublicFaqVectorIndex.Source {
    private static final String VERSION = "faq_version";
    private final QdrantClient client;
    private final String collection;
    private final QdrantVectorStore vectors;
    private final EmbeddingModel embeddings;
    private final List<Document> documents;
    private final Map<String, PublicHelp.Article> articles;
    private final List<PointId> currentIds;
    private final Filter currentVersions;

    QdrantPublicFaqVectors(QdrantClient client, String collection, QdrantVectorStore vectors, EmbeddingModel embeddings,
                           List<PublicHelp.Article> corpus, String embeddingModel) {
        this.client = client;
        this.collection = collection;
        this.vectors = vectors;
        this.embeddings = embeddings;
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

    @Override
    public Prepared prepare(boolean reindex) throws Exception {
        if (documents.isEmpty() || articles.values().stream().anyMatch(article ->
                AiLocationGuard.sensitive(article.id()) || AiLocationGuard.sensitive(article.searchText()))) {
            return new Prepared(false, false);
        }
        if (reindex) vectors.afterPropertiesSet();
        else if (!client.collectionExistsAsync(collection).get()) return new Prepared(false, false);
        var params = client.getCollectionInfoAsync(collection).get().getConfig().getParams().getVectorsConfig().getParams();
        if (params.getSize() != PublicFaqVectorConfiguration.DIMENSIONS || params.getDistance() != Distance.Cosine) {
            throw new IllegalStateException("Public FAQ collection requires matching cosine vectors");
        }
        var existing = storedIds(client, collection, currentIds);
        var missing = documents.stream().filter(document -> !existing.contains(document.getId())).toList();
        if (missing.isEmpty()) return new Prepared(true, false);
        if (!reindex) return new Prepared(false, false);
        vectors.add(missing);
        boolean ready = storedIds(client, collection, currentIds).containsAll(articles.keySet());
        return new Prepared(ready, ready);
    }

    private static Set<String> storedIds(QdrantClient client, String collection, List<PointId> ids)
            throws InterruptedException, ExecutionException {
        return client.retrieveAsync(collection, ids, false, false, null).get().stream()
                .map(point -> point.getId().getUuid()).collect(Collectors.toSet());
    }

    @Override
    public Optional<PublicHelp.Article> find(PublicFaqQuery question) throws ExecutionException, InterruptedException {
        if (AiLocationGuard.sensitive(question.text())) return Optional.empty();
        // 문서 본문은 발행본에서 읽으므로 응답에는 ID와 점수만 필요하다.
        var request = QueryPoints.newBuilder().setCollectionName(collection)
                .setQuery(QueryFactory.nearest(embeddings.embed(question.text())))
                .setFilter(currentVersions).setLimit(CANDIDATES)
                .setWithPayload(WithPayloadSelectorFactory.enable(false))
                .setWithVectors(WithVectorsSelectorFactory.enable(false)).build();
        List<ScoredPoint> matches = client.queryAsync(request).get();
        var candidates = matches.stream()
                .map(hit -> new Match(articles.get(hit.getId().getUuid()), Float.isFinite(hit.getScore()) ? hit.getScore() : 0))
                .toList();
        return groundedAnswer(question, candidates, articles.values());
    }
}
