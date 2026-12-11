package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QdrantGrpcClient;
import org.springframework.ai.vectorstore.qdrant.QdrantVectorStore;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import java.time.Duration;
import java.util.regex.Pattern;

@Configuration(proxyBeanMethods = false)
@Profile("(prod | blue | green) & !local")
@Conditional(AiAssistantAccess.Enabled.class)
@ConditionalOnProperty(prefix = "reserve.ai.pilot", name = "faq-vector-enabled", havingValue = "true")
class ProductionPublicFaqVectorConfiguration {
    private static final Pattern DNS_NAME = Pattern.compile(
            "(?i)(?=.{1,253}$)(?=.*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
                    + "(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*");

    @Bean(destroyMethod = "close")
    QdrantClient productionPublicFaqVectorClient(Environment environment) {
        String host = environment.getProperty("reserve.ai.pilot.faq-qdrant-host", "");
        String readKey = environment.getProperty("reserve.ai.pilot.faq-qdrant-read-key", "");
        if (!DNS_NAME.matcher(host).matches() || readKey.isBlank()) {
            throw new IllegalStateException("Pilot FAQ vector search requires a TLS hostname and read key");
        }
        return new QdrantClient(QdrantGrpcClient.newBuilder(host, 6334, true)
                .withApiKey(readKey).withTimeout(Duration.ofSeconds(3)).build());
    }

    @Bean
    PublicFaqVectorIndex productionPublicFaqVectorIndex(QdrantClient client, ObjectMapper mapper, Environment environment) {
        String model = PublicFaqVectorConfiguration.DEFAULT_MODEL;
        var embeddings = PublicFaqVectorConfiguration.embeddings(model, AiAssistantAccess.load(environment).apiKey(environment));
        var vectors = QdrantVectorStore.builder(client, embeddings)
                .collectionName(PublicFaqVectorIndex.COLLECTION).initializeSchema(false).build();
        return new PublicFaqVectorIndex(client, PublicFaqVectorIndex.COLLECTION, vectors, embeddings,
                new PublicHelp(mapper).articles(), model, System::nanoTime);
    }

    @Bean
    ApplicationRunner checkProductionPublicFaqVectorIndex(PublicFaqVectorIndex index) {
        return args -> PublicFaqVectorConfiguration.prepareIndex(index, false);
    }
}
