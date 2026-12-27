package kr.it.reserve.assistant;

import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.member.entity.Member;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Clock;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;

record AiAssistantAccess(Mode mode, Set<Long> memberIds, Instant creditUntil, Instant cutoff, int grantLimit) {
    enum Mode { OFF, LOCAL, PILOT }

    private static final String LOCAL_PROFILE = "local & !prod & !blue & !green";
    private static final String PILOT_PROFILE = "(prod | blue | green) & !local";
    private static final String PILOT = "reserve.ai.pilot.";
    private static final long CREDIT_MARGIN_SECONDS = 60;

    static AiAssistantAccess load(Environment environment) {
        Mode mode = mode(environment);
        if (mode == Mode.LOCAL) {
            Instant expiry = date(environment, "reserve.ai.free-credit-until");
            return local(expiry);
        }
        if (mode == Mode.OFF) return new AiAssistantAccess(mode, Set.of(), Instant.EPOCH, Instant.EPOCH, 0);

        Instant expiry = date(environment, PILOT + "free-credit-until");
        Instant verified = date(environment, PILOT + "verified-until");
        Instant early = expiry.minusSeconds(CREDIT_MARGIN_SECONDS);
        return new AiAssistantAccess(mode, ids(environment.getProperty(PILOT + "member-ids", "")),
                expiry, verified.isBefore(early) ? verified : early, grantLimit(environment));
    }

    static AiAssistantAccess local(Instant expiry) {
        return new AiAssistantAccess(Mode.LOCAL, Set.of(), expiry, expiry, 0);
    }

    boolean allows(Member member) {
        return member.getId() != null && member.isAdmin() && (mode == Mode.LOCAL || mode == Mode.PILOT && memberIds.contains(member.getId()));
    }

    boolean pilot() { return mode == Mode.PILOT; }

    boolean terraEnabled(Environment environment) {
        return mode == Mode.LOCAL && enabled(environment, "reserve.ai.terra-enabled");
    }

    String apiKey(Environment environment) {
        if (pilot()) return environment.getProperty(PILOT + "api-key", "");
        return mode == Mode.LOCAL && !enabled(environment, "reserve.ai.offline-only")
                ? environment.getProperty("OPENAI_API_KEY", "") : "";
    }

    LocalAiTurnLimits limits(StringRedisTemplate redis, RedisNamespace namespace, Environment environment) {
        RedisNamespace required = pilot() ? RedisNamespace.PRODUCTION : RedisNamespace.LOCAL;
        boolean valid = namespace == required && (!pilot() || "reserve_app".equals(environment.getProperty("reserve.redis.username")));
        boolean localOnly = mode == Mode.LOCAL && enabled(environment, "reserve.ai.offline-only");
        return new LocalAiTurnLimits(valid ? redis : null, required, creditUntil, cutoff, grantLimit, Clock.systemUTC(), localOnly);
    }

    private static Mode mode(Environment environment) {
        if (environment.matchesProfiles(LOCAL_PROFILE) && enabled(environment, "reserve.ai.enabled")) return Mode.LOCAL;
        if (environment.matchesProfiles(PILOT_PROFILE) && enabled(environment, PILOT + "enabled")) return Mode.PILOT;
        return Mode.OFF;
    }

    private static boolean enabled(Environment environment, String property) {
        return "true".equalsIgnoreCase(environment.getProperty(property));
    }

    private static Instant date(Environment environment, String property) {
        try {
            Instant value = Instant.parse(environment.getProperty(property, ""));
            value.toEpochMilli();
            return value;
        } catch (DateTimeException | ArithmeticException invalid) {
            return Instant.EPOCH;
        }
    }

    private static Set<Long> ids(String raw) {
        Set<Long> ids = new HashSet<>();
        for (String part : raw.split(",", -1)) {
            try {
                long id = Long.parseLong(part.strip());
                if (id <= 0) return Set.of();
                ids.add(id);
            } catch (NumberFormatException invalid) {
                return Set.of();
            }
        }
        return Set.copyOf(ids);
    }

    private static int grantLimit(Environment environment) {
        try {
            int limit = Integer.parseInt(environment.getProperty(PILOT + "max-requests", ""));
            return limit > 0 && limit <= LocalAiTurnLimits.PER_MONTH ? limit : 0;
        } catch (NumberFormatException invalid) {
            return 0;
        }
    }

    static final class LocalAutomation implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var environment = context.getEnvironment();
            return mode(environment) == Mode.LOCAL && enabled(environment, "reserve.ai.offline-only");
        }
    }

    static final class Enabled implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return mode(context.getEnvironment()) != Mode.OFF;
        }
    }
}
