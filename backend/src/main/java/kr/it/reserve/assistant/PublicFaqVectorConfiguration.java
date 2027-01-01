package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QdrantGrpcClient;
import kr.it.reserve.global.redis.RedisNamespace;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.ai.document.MetadataMode;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.embedding.EmbeddingRequest;
import org.springframework.ai.embedding.EmbeddingResponse;
import org.springframework.ai.openai.OpenAiEmbeddingModel;
import org.springframework.ai.openai.OpenAiEmbeddingOptions;
import org.springframework.ai.vectorstore.qdrant.QdrantVectorStore;
import org.springframework.boot.ApplicationRunner;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Duration;
import java.time.Instant;

@Configuration(proxyBeanMethods = false)
@Profile("local & !prod & !blue & !green")
@Conditional(AiAssistantAccess.Enabled.class)
@ConditionalOnProperty(prefix = "reserve.ai", name = "offline-only", havingValue = "false", matchIfMissing = true)
@ConditionalOnProperty(prefix = "reserve.rag", name = "enabled", havingValue = "true")
@ConditionalOnProperty(prefix = "reserve.rag", name = "faq-local", havingValue = "false", matchIfMissing = true)
class PublicFaqVectorConfiguration {
    private static final Logger LOG = LoggerFactory.getLogger(PublicFaqVectorConfiguration.class);
    static final String DEFAULT_MODEL = "text-embedding-3-small";
    static final int DIMENSIONS = 1536;

    @Bean(destroyMethod = "close")
    QdrantClient publicFaqVectorClient(Environment environment) {
        return localClient(environment.getProperty("reserve.rag.qdrant-port", Integer.class, 6334));
    }

    @Bean
    PublicFaqVectorIndex publicFaqVectorIndex(QdrantClient client, ObjectMapper mapper, Environment environment) {
        String model = environment.getProperty("reserve.rag.embedding-model", DEFAULT_MODEL);
        var embeddings = embeddings(model, environment.getRequiredProperty("OPENAI_API_KEY"));
        var vectors = vectorStore(client, PublicFaqVectorIndex.COLLECTION, embeddings);
        return new PublicFaqVectorIndex(client, PublicFaqVectorIndex.COLLECTION, vectors, embeddings,
                new PublicHelp(mapper).articles(), model, System::nanoTime);
    }

    @Bean
    @ConditionalOnProperty(prefix = "reserve.rag", name = "store-local", havingValue = "false", matchIfMissing = true)
    StoreAiSemanticSearch storeAiSemanticSearch(Environment environment, ObjectProvider<StringRedisTemplate> redis,
                                                ObjectProvider<RedisNamespace> namespace) {
        var access = AiAssistantAccess.load(environment);
        var limits = access.limits(redis.getIfAvailable(), namespace.getIfAvailable(), environment);
        return new StoreAiSemanticSearch(embeddings(DEFAULT_MODEL, access.apiKey(environment)), limits);
    }

    @Bean
    ApplicationRunner preparePublicFaqVectorIndex(PublicFaqVectorIndex index, Environment environment) {
        return args -> prepareIndex(index, environment.getProperty("reserve.rag.reindex", Boolean.class, false)
                && Instant.now().isBefore(AiAssistantAccess.load(environment).creditUntil()));
    }

    static void prepareIndex(PublicFaqVectorIndex index, boolean reindex) throws InterruptedException {
        try {
            index.prepare(reindex);
            LOG.info("Public FAQ vector index ready: {}", index.ready());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw interrupted;
        } catch (Exception failure) {
            LOG.warn("Public FAQ vector index unavailable: type={}", failure.getClass().getSimpleName());
        }
    }

    static QdrantClient localClient(int port) {
        return new QdrantClient(QdrantGrpcClient.newBuilder("127.0.0.1", port, false)
                .withTimeout(Duration.ofSeconds(3)).build());
    }

    static QdrantVectorStore vectorStore(QdrantClient client, String collection, EmbeddingModel embeddings) {
        return QdrantVectorStore.builder(client, embeddings).collectionName(collection).initializeSchema(true).build();
    }

    static EmbeddingModel embeddings(String model, String apiKey) {
        if (!DEFAULT_MODEL.equals(model) && !"text-embedding-3-large".equals(model)) {
            throw new IllegalArgumentException("Unsupported public FAQ embedding model");
        }
        var options = OpenAiEmbeddingOptions.builder().model(model).dimensions(DIMENSIONS)
                .apiKey(apiKey).timeout(Duration.ofSeconds(5)).maxRetries(0).build();
        var provider = OpenAiEmbeddingModel.builder().metadataMode(MetadataMode.NONE).options(options).build();
        return new EmbeddingModel() {
            @Override public EmbeddingResponse call(EmbeddingRequest request) {
                request.getInstructions().forEach(AiLocationGuard::requireSafe);
                return provider.call(request);
            }
            @Override public float[] embed(Document document) {
                AiLocationGuard.requireSafe(document.getText());
                return provider.embed(document);
            }
            // 스키마와 관측 정보는 설정된 차원을 사용해 공급사 호출을 만들지 않는다.
            @Override public int dimensions() { return DIMENSIONS; }
        };
    }
}
