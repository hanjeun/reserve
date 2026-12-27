package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;

import java.nio.file.Path;

@Configuration(proxyBeanMethods = false)
@Profile("local & !prod & !blue & !green")
@Conditional(LocalStoreEmbeddingConfiguration.WorkerEnabled.class)
class LocalStoreEmbeddingConfiguration {
    private static final Logger LOG = LoggerFactory.getLogger(LocalStoreEmbeddingConfiguration.class);

    static final class WorkerEnabled implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var environment = context.getEnvironment();
            return environment.getProperty("reserve.rag.store-local", Boolean.class, false)
                    || faqEnabled(environment);
        }
    }

    static final class FaqEnabled implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return faqEnabled(context.getEnvironment());
        }
    }

    private static boolean faqEnabled(Environment environment) {
        boolean offline = environment.getProperty("reserve.ai.offline-only", Boolean.class, false)
                && environment.getProperty("reserve.ai.enabled", Boolean.class, false);
        boolean reuse = environment.getProperty("reserve.rag.store-local", Boolean.class, false)
                && !environment.getProperty("reserve.rag.enabled", Boolean.class, false);
        return environment.getProperty("reserve.rag.faq-local", Boolean.class, offline || reuse);
    }

    @Bean(destroyMethod = "close")
    LocalStoreEmbeddingWorker storeEmbeddingWorker(ObjectMapper mapper, Environment environment) {
        var defaultDirectory = Path.of(System.getProperty("user.home"), ".codex", "local-data", "RESERVE", "preview-runtime", "store-embeddings");
        var directory = Path.of(environment.getProperty("reserve.rag.store-local-directory", defaultDirectory.toString()));
        return new LocalStoreEmbeddingWorker(mapper, directory.toAbsolutePath(),
                Path.of("..", "scripts", "local_search_embeddings.py").toAbsolutePath().normalize());
    }

    @Bean
    @ConditionalOnProperty(prefix = "reserve.rag", name = "store-local", havingValue = "true")
    StoreAiSemanticSearch localStoreAiSemanticSearch(LocalStoreEmbeddingWorker worker) {
        return new StoreAiSemanticSearch(worker, null);
    }

    @Bean
    @Lazy
    @Conditional(FaqEnabled.class)
    @ConditionalOnProperty(prefix = "reserve.rag", name = "faq-local-qdrant", havingValue = "true")
    LocalFaqQdrant localFaqQdrant(Environment environment) {
        int port = environment.getProperty("reserve.rag.qdrant-port", Integer.class, 6334);
        return new LocalFaqQdrant(PublicFaqVectorConfiguration.localClient(port), false);
    }

    @Bean
    @Conditional(FaqEnabled.class)
    PublicFaqVectorIndex localPublicFaqVectorIndex(LocalStoreEmbeddingWorker worker, ObjectMapper mapper,
                                                   ObjectProvider<LocalFaqQdrant> qdrant, Environment environment) {
        var features = LocalFaqFeatures.load(environment);
        LocalFaqQdrant client = null;
        if (features.qdrant()) {
            try {
                client = qdrant.getIfAvailable();
            } catch (RuntimeException unavailable) {
                LOG.warn("Local FAQ vector client unavailable: type={}", unavailable.getClass().getSimpleName());
            }
        }
        return new PublicFaqVectorIndex(worker, new PublicHelp(mapper), client, features, System::nanoTime);
    }

    @Bean
    ApplicationRunner warmLocalStoreEmbeddings(LocalStoreEmbeddingWorker worker, ObjectProvider<PublicFaqVectorIndex> indexes) {
        return args -> {
            try {
                worker.warmUp();
            } catch (RuntimeException unavailable) {
                LOG.warn("Local store embedding warmup failed: type={}", unavailable.getClass().getSimpleName());
                return;
            }
            var index = indexes.getIfAvailable();
            if (index != null && index.onDevice()) {
                PublicFaqVectorConfiguration.prepareIndex(index, false);
            }
        };
    }
}
