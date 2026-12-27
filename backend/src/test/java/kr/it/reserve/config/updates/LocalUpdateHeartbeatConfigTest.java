package kr.it.reserve.config.updates;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;

import java.time.Duration;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class LocalUpdateHeartbeatConfigTest {
    private final EntityUpdateStream stream = mock(EntityUpdateStream.class);
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(LocalUpdateHeartbeatConfig.class)
            .withBean(EntityUpdateStream.class, () -> stream);

    @Test
    void onlyHeartbeatRunsInIsolatedPreviewAndStopsWithContext() {
        var executor = new AtomicReference<ScheduledExecutorService>();
        context.withPropertyValues("spring.profiles.active=local", "server.address=127.0.0.1",
                "reserve.scheduling.enabled=false").run(app -> {
            assertThat(app).doesNotHaveBean(ScheduledAnnotationBeanPostProcessor.class);
            executor.set(app.getBean("localUpdateHeartbeat", ScheduledExecutorService.class));
            // 동기화된 heartbeat의 잠금을 호출 대기 중에 점유하지 않는다.
            await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> verify(stream, atLeastOnce()).heartbeat());
        });
        assertThat(executor.get().isShutdown()).isTrue();
    }

    @Test
    void noSecondTimerOnNormalOrNonLocalServers() {
        var loopback = context.withPropertyValues("server.address=127.0.0.1");
        var local = loopback.withPropertyValues("spring.profiles.active=local");
        local.run(app -> assertThat(app).doesNotHaveBean("localUpdateHeartbeat"));
        local.withPropertyValues("reserve.scheduling.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean("localUpdateHeartbeat"));
        context.withPropertyValues("spring.profiles.active=local", "server.address=0.0.0.0", "reserve.scheduling.enabled=false")
                .run(app -> assertThat(app).doesNotHaveBean("localUpdateHeartbeat"));
        for (String profile : new String[]{"prod", "local,prod", "local,blue", "local,green"}) {
            loopback.withPropertyValues("spring.profiles.active=" + profile, "reserve.scheduling.enabled=false")
                    .run(app -> assertThat(app).doesNotHaveBean("localUpdateHeartbeat"));
        }
    }
}
