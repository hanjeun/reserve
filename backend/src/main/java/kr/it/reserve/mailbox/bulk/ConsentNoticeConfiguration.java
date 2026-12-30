package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.member.service.ConsentNoticeEligibility;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.mail.consent-notice.enabled", havingValue = "true")
class ConsentNoticeConfiguration {
    @Bean
    ConsentNoticeStore consentNoticeStore(JdbcTemplate db, PlatformTransactionManager tx, RedisNamespace namespace,
            ObjectProvider<ConsentNoticeEligibility> eligibility, DataSource source, Environment env,
            @Value("${reserve.mail.consent-notice.address-key:}") String addressKey) throws SQLException {
        boolean local = namespace == RedisNamespace.LOCAL;
        if (local) {
            try (var connection = source.getConnection()) {
                if (!env.acceptsProfiles(Profiles.of("local & !prod & !blue & !green"))
                        || !"127.0.0.1".equals(env.getProperty("server.address"))
                        || !connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                    throw new IllegalStateException("Consent simulation requires a loopback preview");
                }
            }
        } else if (!env.acceptsProfiles(Profiles.of("!local & (prod | blue | green)"))) {
            throw new IllegalStateException("Unexpected consent notice environment");
        }
        db.queryForList("""
                SELECT history_id, due_on, local_only, consent_on, request_id, recipient_tag, payload_hash, state, next_ms,
                       attempts, first_attempt_ms, lease_token, provider_id, reason, completed_ms
                FROM marketing_consent_notice WHERE 1 = 0
                """);
        return new ConsentNoticeStore(db, tx, Clock.systemDefaultZone(), local, addressKey, eligibility::getIfAvailable);
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnProperty(name = "reserve.mail.consent-notice.dispatch-enabled", havingValue = "true")
    Dispatch consentNoticeDispatch(ConsentNoticeStore store, AdminMailService mail, ResourceRateLimiter limits,
            RedisNamespace namespace, Environment env, ObjectMapper json,
            @Value("${reserve.mail.bulk.api-key:}") String key,
            @Value("${mail.from:${mail.username:}}") String from) {
        boolean local = namespace == RedisNamespace.LOCAL;
        if (!local && (!env.getProperty("reserve.scheduling.enabled", Boolean.class, true)
                || !env.getProperty("reserve.resource-limits.enabled", Boolean.class, false)
                || !ConsentNoticeStore.validAddress(from, false))) {
            throw new IllegalStateException("Live consent notices require scheduling, shared mail limits and a sender");
        }
        var transport = local ? BulkMailTransport.simulation() : BulkMailTransport.resend(key, json);
        return new Dispatch(new ConsentNoticeWorker(store, transport, limits, mail,
                local ? "notify@example.test" : from, local, Clock.systemDefaultZone()));
    }

    // 외부 메일 응답을 기다리는 동안 다른 주기 작업을 막지 않아요.
    static final class Dispatch implements AutoCloseable {
        private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("consent-notice").daemon(true).factory());
        private final ConsentNoticeWorker worker;

        Dispatch(ConsentNoticeWorker worker) {
            this.worker = worker;
        }

        @EventListener(ApplicationReadyEvent.class)
        public void start() {
            timer.scheduleWithFixedDelay(worker::tick, 15, 60, TimeUnit.SECONDS);
        }

        @Override
        public void close() {
            timer.shutdownNow();
        }
    }
}
