package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.mailbox.service.MarketingMailRecipients;
import kr.it.reserve.member.repository.MemberRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.mail.bulk.enabled", havingValue = "true")
class BulkMailConfiguration {
    @Bean
    BulkMailStore bulkMailStore(JdbcTemplate db, PlatformTransactionManager tx, ObjectMapper json,
                                MarketingMailRecipients recipients) {
        db.queryForList("SELECT b.batch_id, j.job_id FROM admin_mail_batch b JOIN admin_mail_outbox j ON j.batch_id = b.batch_id WHERE 1 = 0");
        return new BulkMailStore(db, tx, json, recipients);
    }

    @Bean
    BulkMailService bulkMailService(BulkMailStore store, AdminMailService mail,
            RateLimiter rates, RedisNamespace namespace, @Value("${mail.from:${mail.username}}") String from,
            @Value("${mail.from-name:RESERVE}") String name) {
        return new BulkMailService(store, mail, rates, name + " <" + from + ">",
                namespace == RedisNamespace.LOCAL, Clock.systemUTC());
    }

    @Bean(destroyMethod = "close")
    Dispatch bulkMailDispatch(BulkMailStore store, AdminMailService mail, MemberRepository members, ResourceRateLimiter limits,
            StringRedisTemplate redis, RedisNamespace namespace, DataSource source, Environment env, ObjectMapper json,
            @Value("${reserve.mail.bulk.api-key:}") String key) throws SQLException {
        boolean local = namespace == RedisNamespace.LOCAL;
        if (local) {
            try (var connection = source.getConnection()) {
                if (!"127.0.0.1".equals(env.getProperty("server.address"))
                        || !connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                    throw new IllegalStateException("Bulk simulation requires a loopback preview");
                }
            }
        } else if (!env.getProperty("reserve.scheduling.enabled", Boolean.class, true)) {
            throw new IllegalStateException("Live bulk dispatch requires scheduling");
        }
        var clock = Clock.systemUTC();
        var transport = local ? BulkMailTransport.simulation() : BulkMailTransport.resend(key, json);
        var worker = new BulkMailWorker(store, transport, mail, members, limits, clock, local);
        return new Dispatch(new BulkMailStream(redis, namespace.prefix() + "mail:bulk:v1", store, worker, local, clock));
    }

    // 공급자 응답을 기다리는 동안 예약 만료와 다른 주기 작업을 막지 않아요.
    static final class Dispatch implements AutoCloseable {
        private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("bulk-mail").daemon(true).factory());
        private final BulkMailStream stream;

        Dispatch(BulkMailStream stream) {
            this.stream = stream;
        }

        @EventListener(ApplicationReadyEvent.class)
        public void start() {
            timer.scheduleWithFixedDelay(stream::tick, 1, 1, TimeUnit.SECONDS);
        }

        public void close() {
            timer.shutdownNow();
        }
    }
}
