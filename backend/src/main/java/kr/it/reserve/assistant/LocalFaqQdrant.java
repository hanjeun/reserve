package kr.it.reserve.assistant;

import io.qdrant.client.ConditionFactory;
import io.qdrant.client.PointIdFactory;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QueryFactory;
import io.qdrant.client.VectorsFactory;
import io.qdrant.client.WithPayloadSelectorFactory;
import io.qdrant.client.WithVectorsSelectorFactory;
import io.qdrant.client.grpc.Collections.Distance;
import io.qdrant.client.grpc.Collections.VectorParams;
import io.qdrant.client.grpc.Common.Filter;
import io.qdrant.client.grpc.Common.PointId;
import io.qdrant.client.grpc.Points.PointStruct;
import io.qdrant.client.grpc.Points.QueryPoints;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;

/** 발행한 공개 예문의 모델별 ID와 벡터만 담아요. 기존 컬렉션은 열지 않아요. */
final class LocalFaqQdrant implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(LocalFaqQdrant.class);
    private static final int SIZE = 2 * LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
    private final QdrantClient client;
    private final String collection;
    private boolean owned;
    private Map<PointId, Integer> positions = Map.of();
    private List<LocalPublicFaqVectors.Example> indexed = List.of();

    LocalFaqQdrant(QdrantClient client, boolean testing) {
        this.client = client;
        this.collection = (testing ? "reserve_test_faq_cpu_" : "reserve_local_faq_cpu_") + UUID.randomUUID();
    }

    String collection() { return collection; }

    synchronized void publish(List<LocalPublicFaqVectors.Example> examples) {
        positions = Map.of();
        indexed = List.of();
        var ids = new HashMap<PointId, Integer>();
        var points = new ArrayList<PointStruct>();
        for (var example : examples) {
            var id = PointIdFactory.id(UUID.fromString(example.version()));
            if (ids.putIfAbsent(id, ids.size()) != null) throw new IllegalArgumentException("Duplicate public FAQ version");
            points.add(PointStruct.newBuilder().setId(id).setVectors(VectorsFactory.vectors(example.vector())).build());
        }
        try {
            if (!owned) {
                var params = VectorParams.newBuilder().setSize(SIZE).setDistance(Distance.Cosine).build();
                if (!client.createCollectionAsync(collection, params).get().getResult()) return;
                owned = true;
            }
            client.upsertAsync(collection, points).get();
            positions = Map.copyOf(ids);
            indexed = examples;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Public FAQ indexing interrupted");
        } catch (ExecutionException | RuntimeException unavailable) {
            LOG.warn("Local FAQ index unavailable, using CPU search: type={}", unavailable.getClass().getSimpleName());
        }
    }

    synchronized Optional<double[]> scores(float[] vector, List<LocalPublicFaqVectors.Example> expected) throws InterruptedException {
        // 교체 직전 시작한 질문에 새 배열의 점수를 섞지 않아요.
        return indexed == expected ? scores(vector) : Optional.empty();
    }

    synchronized Optional<double[]> scores(float[] vector) throws InterruptedException {
        if (positions.isEmpty()) return Optional.empty();
        var request = QueryPoints.newBuilder().setCollectionName(collection)
                .setQuery(QueryFactory.nearest(vector)).setLimit(positions.size())
                .setFilter(Filter.newBuilder().addMust(ConditionFactory.hasId(List.copyOf(positions.keySet()))))
                .setWithPayload(WithPayloadSelectorFactory.enable(false))
                .setWithVectors(WithVectorsSelectorFactory.enable(false)).build();
        try {
            var hits = client.queryAsync(request).get();
            if (hits.size() != positions.size()) return Optional.empty();
            var pending = new HashMap<>(positions);
            var result = new double[positions.size()];
            for (var hit : hits) {
                var index = pending.remove(hit.getId());
                if (index == null || !Float.isFinite(hit.getScore())) return Optional.empty();
                result[index] = hit.getScore();
            }
            return Optional.of(result);
        } catch (ExecutionException | RuntimeException unavailable) {
            positions = Map.of();
            indexed = List.of();
            LOG.warn("Local FAQ retrieval unavailable, using CPU search: type={}", unavailable.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    @Override
    public synchronized void close() {
        try {
            if (owned) client.deleteCollectionAsync(collection).get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | RuntimeException unavailable) {
            LOG.warn("Local FAQ cleanup unavailable: type={}", unavailable.getClass().getSimpleName());
        } finally {
            owned = false;
            positions = Map.of();
            indexed = List.of();
            client.close();
        }
    }
}
