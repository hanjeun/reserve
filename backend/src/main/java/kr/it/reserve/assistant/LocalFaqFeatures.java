package kr.it.reserve.assistant;

import dev.openfeature.sdk.FeatureProvider;
import dev.openfeature.sdk.ImmutableContext;
import dev.openfeature.sdk.providers.memory.Flag;
import dev.openfeature.sdk.providers.memory.InMemoryProvider;
import org.springframework.core.env.Environment;

import java.util.Map;

/** 전역 공급자·사용자 문맥 없이 로컬 FAQ의 선택 기능만 시작할 때 평가해요. */
record LocalFaqFeatures(boolean hybrid, boolean cache, boolean qdrant) {
    static final LocalFaqFeatures BASIC = new LocalFaqFeatures(false, false, false);

    static LocalFaqFeatures load(Environment environment) {
        try {
            return read(new InMemoryProvider(Map.of(
                    "hybrid", flag(environment, "hybrid", true),
                    "cache", flag(environment, "cache", true),
                    "qdrant", flag(environment, "qdrant", false))));
        } catch (RuntimeException unavailable) {
            return BASIC;
        }
    }

    static LocalFaqFeatures read(FeatureProvider provider) {
        var context = new ImmutableContext();
        try {
            provider.initialize(context);
            try {
                return new LocalFaqFeatures(enabled(provider, "hybrid", context), enabled(provider, "cache", context),
                        enabled(provider, "qdrant", context));
            } finally {
                provider.shutdown();
            }
        } catch (Exception failure) {
            if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
            return BASIC;
        }
    }

    private static Flag<Boolean> flag(Environment environment, String name, boolean fallback) {
        boolean enabled = environment.getProperty("reserve.rag.faq-local-" + name, Boolean.class, fallback);
        return Flag.<Boolean>builder().variants(Map.of("on", true, "off", false))
                .defaultVariant(enabled ? "on" : "off").build();
    }

    private static boolean enabled(FeatureProvider provider, String name, ImmutableContext context) {
        var evaluated = provider.getBooleanEvaluation(name, false, context);
        return evaluated.getErrorCode() == null && Boolean.TRUE.equals(evaluated.getValue());
    }
}
