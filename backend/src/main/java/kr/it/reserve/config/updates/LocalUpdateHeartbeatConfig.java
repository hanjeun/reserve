package kr.it.reserve.config.updates;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@Profile("local & !prod & !blue & !green")
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.scheduling.enabled", havingValue = "false")
class LocalUpdateHeartbeatConfig {
    // 일반 작업이 꺼져도 닫힌 탭의 SSE 연결은 타임아웃 전에 회수한다.
    @Bean(destroyMethod = "shutdownNow")
    @ConditionalOnProperty(name = "server.address", havingValue = "127.0.0.1")
    ScheduledExecutorService localUpdateHeartbeat(EntityUpdateStream stream) {
        var executor = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("local-update-heartbeat").daemon().factory());
        executor.scheduleWithFixedDelay(stream::heartbeat, 5, 5, TimeUnit.SECONDS);
        return executor;
    }
}
