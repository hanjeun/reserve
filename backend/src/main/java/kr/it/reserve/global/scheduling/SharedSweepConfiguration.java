package kr.it.reserve.global.scheduling;

import org.aopalliance.intercept.MethodInterceptor;
import org.springframework.aop.support.DefaultPointcutAdvisor;
import org.springframework.aop.support.annotation.AnnotationMatchingPointcut;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.convert.DurationStyle;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Role;
import org.springframework.core.Ordered;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.util.StringUtils;

import java.time.Clock;
import java.time.Duration;
import java.time.ZonedDateTime;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.scheduling.shared-leases-enabled", havingValue = "true")
class SharedSweepConfiguration {

    @Bean
    @DependsOnDatabaseInitialization
    SweepLease sweepLease(JdbcTemplate jdbc) {
        return new SweepLease(jdbc);
    }

    @Bean
    @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
    static DefaultPointcutAdvisor sweepAdvisor(ObjectProvider<SweepLease> gate, Environment environment) {
        MethodInterceptor interceptor = invocation -> {
            var method = invocation.getMethod();
            var sweep = method.getAnnotation(SharedSweep.class);
            var schedule = method.getAnnotation(Scheduled.class);
            if (sweep == null || schedule == null || method.getReturnType() != void.class || method.getParameterCount() != 0) {
                throw new IllegalStateException("Shared sweeps must be scheduled void methods");
            }
            LongSupplier delay = delayMillis(schedule, environment, Clock.systemDefaultZone(), System::nanoTime);
            gate.getObject().execute(sweep.value(), delay, invocation::proceed);
            return null;
        };
        var pointcut = AnnotationMatchingPointcut.forMethodAnnotation(SharedSweep.class);
        var advisor = new DefaultPointcutAdvisor(pointcut, interceptor);
        advisor.setOrder(Ordered.HIGHEST_PRECEDENCE + 100);
        return advisor;
    }

    static LongSupplier delayMillis(Scheduled schedule, Environment environment, Clock clock, LongSupplier nanoTime) {
        if (!schedule.cron().isBlank()) {
            var cron = CronExpression.parse(environment.resolveRequiredPlaceholders(schedule.cron()));
            var zone = environment.resolveRequiredPlaceholders(schedule.zone());
            var zoneId = zone.isBlank() ? clock.getZone() : StringUtils.parseTimeZoneString(zone).toZoneId();
            return () -> {
                // 완료 후 1분을 모두 막으면 매분 실행되는 작업이 다음 회차를 건너뛰어요.
                var now = ZonedDateTime.ofInstant(clock.instant(), zoneId);
                var next = cron.next(now);
                return next == null ? 60_000L : Math.min(60_000L, Math.ceilDiv(Duration.between(now, next).toNanos(), 1_000_000L));
            };
        }
        boolean fixedRate = schedule.fixedRate() > 0 || !schedule.fixedRateString().isBlank();
        long value = fixedRate ? schedule.fixedRate() : schedule.fixedDelay();
        String text = fixedRate ? schedule.fixedRateString() : schedule.fixedDelayString();
        long interval = value > 0 ? schedule.timeUnit().toMillis(value)
                : DurationStyle.detectAndParse(environment.resolveRequiredPlaceholders(text), schedule.timeUnit().toChronoUnit()).toMillis();
        if (!fixedRate) return () -> interval;
        long started = nanoTime.getAsLong();
        return () -> Math.max(0, interval - TimeUnit.NANOSECONDS.toMillis(nanoTime.getAsLong() - started));
    }
}
