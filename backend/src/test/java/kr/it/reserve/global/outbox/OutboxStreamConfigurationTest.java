package kr.it.reserve.global.outbox;

import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkTaskProcessor;
import kr.it.reserve.file.service.FileDeletionTaskProcessor;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.notification.service.ReservationNotificationDispatcher;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.connection.RedisStreamCommands.XAddOptions;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.function.LongConsumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class OutboxStreamConfigurationTest {
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withPropertyValues("spring.profiles.active=local")
            .withUserConfiguration(OutboxStreamConfiguration.class)
            .withBean(RedisNamespace.class, () -> RedisNamespace.LOCAL)
            .withBean(StringRedisTemplate.class, () -> redis, definition -> definition.setLazyInit(true))
            .withBean(ReservationNotificationDispatcher.class, () -> mock(ReservationNotificationDispatcher.class))
            .withBean(FileDeletionTaskProcessor.class, () -> mock(FileDeletionTaskProcessor.class))
            .withBean(OAuthUnlinkTaskProcessor.class, () -> mock(OAuthUnlinkTaskProcessor.class));

    @Test
    void isolatedPreviewOrMissingOptInCannotDispatch() {
        context.withPropertyValues("reserve.redis.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(OutboxStreams.class));
        context.withPropertyValues("reserve.outbox.streams.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(OutboxStreams.class));
        context.withPropertyValues("reserve.redis.enabled=true", "reserve.outbox.streams.enabled=true",
                        "reserve.scheduling.enabled=false")
                .run(app -> assertThat(app).doesNotHaveBean(OutboxStreams.class));
        context.withPropertyValues("spring.profiles.active=local,prod", "reserve.redis.enabled=true",
                        "reserve.outbox.streams.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(OutboxStreams.class));
        verifyNoInteractions(redis);
    }

    @Test
    void enabledWorkersWaitUntilReadyAndOnlyPublishTheirOwnIds() {
        StreamOperations<String, String, String> ops = mock();
        when(redis.<String, String>opsForStream()).thenReturn(ops);
        context.withPropertyValues("reserve.redis.enabled=true", "reserve.outbox.streams.enabled=true")
                .run(app -> {
                    assertThat(app).hasSingleBean(OutboxStreams.class);
                    OutboxStreams workers = app.getBean(OutboxStreams.class);
                    workers.onCommit(new OutboxSignal(OutboxSignal.Kind.NOTIFICATION, 1));
                    workers.onCommit(new OutboxSignal(OutboxSignal.Kind.FILE_DELETION, 2));
                    workers.onCommit(new OutboxSignal(OutboxSignal.Kind.OAUTH_UNLINK, 3));
                    verifyNoInteractions(ops);
                    app.publishEvent(mock(ApplicationReadyEvent.class));
                    verify(ops, timeout(5000)).add(eq("reserve:local:outbox:v1:notification"), eq(Map.of("id", "1")), any(XAddOptions.class));
                    verify(ops, timeout(5000)).add(eq("reserve:local:outbox:v1:file-deletion"), eq(Map.of("id", "2")), any(XAddOptions.class));
                    verify(ops, timeout(5000)).add(eq("reserve:local:outbox:v1:oauth-unlink"), eq(Map.of("id", "3")), any(XAddOptions.class));
                });
    }

    @Test
    void redisFailureBacksOffAndRetriesTheSameId() {
        StreamOperations<String, String, String> ops = mock();
        when(redis.<String, String>opsForStream()).thenReturn(ops);
        when(ops.add(eq("test"), eq(Map.of("id", "7")), any(XAddOptions.class)))
                .thenThrow(new RedisConnectionFailureException("offline")).thenReturn(null);
        Clock clock = mock(Clock.class);
        when(clock.millis()).thenReturn(100L, 5_000L, 10_100L);
        LongConsumer handler = mock(LongConsumer.class);
        var stream = new OutboxStream(redis, "test", "worker", handler, clock, Duration.ofMinutes(2));
        stream.enqueue(7);
        stream.tick();
        stream.tick();
        verify(ops).add(eq("test"), eq(Map.of("id", "7")), any(XAddOptions.class));
        stream.tick();
        verify(ops, times(2)).add(eq("test"), eq(Map.of("id", "7")), any(XAddOptions.class));
        verify(ops).createGroup("test", ReadOffset.from("0-0"), OutboxStream.GROUP);
        verifyNoInteractions(handler);
    }
}
