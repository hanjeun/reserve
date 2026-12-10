package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import java.nio.file.Path;
import java.util.List;

@Configuration(proxyBeanMethods = false)
@Profile("local & !prod & !blue & !green")
@ConditionalOnProperty(prefix = "reserve.rag", name = "store-local", havingValue = "true")
class LocalStoreEmbeddingConfiguration {
    private static final Logger LOG = LoggerFactory.getLogger(LocalStoreEmbeddingConfiguration.class);

    @Bean(destroyMethod = "close")
    LocalStoreEmbeddingWorker storeEmbeddingWorker(ObjectMapper mapper, Environment environment) {
        var defaultDirectory = Path.of(System.getProperty("user.home"), ".codex", "local-data", "RESERVE", "preview-runtime", "store-embeddings");
        var directory = Path.of(environment.getProperty("reserve.rag.store-local-directory", defaultDirectory.toString()));
        return new LocalStoreEmbeddingWorker(mapper, directory.toAbsolutePath(),
                Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath().normalize());
    }

    @Bean
    StoreAiSemanticSearch localStoreAiSemanticSearch(LocalStoreEmbeddingWorker worker) {
        return new StoreAiSemanticSearch(worker, null);
    }

    @Bean
    ApplicationRunner warmLocalStoreEmbeddings(LocalStoreEmbeddingWorker worker) {
        return args -> {
            try {
                worker.embed(List.of("가게 문의"));
            } catch (RuntimeException unavailable) {
                LOG.warn("Local store embedding warmup failed: type={}", unavailable.getClass().getSimpleName());
            }
        };
    }
}
