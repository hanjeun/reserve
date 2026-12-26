package kr.it.reserve.assistant;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.LongSupplier;

/** 발행본별로 분리하고 질의 원문과 답변 사본 대신 일회성 키의 지문과 발행 ID만 보관해요. */
final class LocalFaqCache {
    private final Cache<String, String> hits;
    private final List<PublicHelp.Article> articles;
    private final String generation = UUID.randomUUID() + ":" + LocalStoreEmbeddingWorker.MODEL_VERSION + ":";

    LocalFaqCache(List<PublicHelp.Article> articles, LongSupplier clock) {
        this.articles = List.copyOf(articles);
        hits = Caffeine.newBuilder().maximumSize(128).expireAfterWrite(Duration.ofMinutes(10))
                .ticker(clock::getAsLong).build();
    }

    Optional<PublicHelp.Article> find(String question) {
        String id = hits.getIfPresent(PublicFaqVectorIndex.documentId(generation + question));
        return id == null ? Optional.empty() : articles.stream().filter(item -> item.id().equals(id)).findFirst();
    }

    void put(PublicFaqQuery query, PublicHelp.Article article) {
        if (!query.searchable() || !articles.contains(article) || !query.covers(article)
                || query.topic() != null && !query.topic().equals(article)) return;
        hits.put(PublicFaqVectorIndex.documentId(generation + query.text()), article.id());
    }
}
