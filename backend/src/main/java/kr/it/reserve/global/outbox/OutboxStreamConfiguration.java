package kr.it.reserve.global.outbox;

import kr.it.reserve.global.redis.RedisNamespace;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Clock;
import java.time.Duration;

@Configuration(proxyBeanMethods = false)
@Profile({"local & !prod & !blue & !green", "!local & (prod | blue | green)"})
@ConditionalOnProperty(name = {"reserve.redis.enabled", "reserve.outbox.streams.enabled"}, havingValue = "true")
@ConditionalOnProperty(name = "reserve.scheduling.enabled", havingValue = "true", matchIfMissing = true)
class OutboxStreamConfiguration {
    @Bean(destroyMethod = "close")
    OutboxStreams outboxStreams(StringRedisTemplate redis, RedisNamespace namespace,
                                OutboxHandlers.Notification notifications,
                                OutboxHandlers.FileDeletion files, OutboxHandlers.OAuthUnlink unlinks) {
        return new OutboxStreams(redis, namespace.prefix() + "outbox:v1:", notifications, files, unlinks,
                Clock.systemDefaultZone(), Duration.ofMinutes(2));
    }

    @Bean
    ApplicationListener<ApplicationReadyEvent> startOutboxStreams(OutboxStreams streams) {
        return event -> streams.start();
    }
}
