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

import java.time.temporal.ChronoUnit;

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
            long delay = delayMillis(schedule, environment);
            gate.getObject().execute(sweep.value(), delay, invocation::proceed);
            return null;
        };
        var pointcut = AnnotationMatchingPointcut.forMethodAnnotation(SharedSweep.class);
        var advisor = new DefaultPointcutAdvisor(pointcut, interceptor);
        advisor.setOrder(Ordered.HIGHEST_PRECEDENCE + 100);
        return advisor;
    }

    private static long delayMillis(Scheduled schedule, Environment environment) {
        if (!schedule.cron().isBlank()) return 60_000;
        if (schedule.fixedDelay() > 0) return schedule.timeUnit().toMillis(schedule.fixedDelay());
        String delay = environment.resolveRequiredPlaceholders(schedule.fixedDelayString());
        return DurationStyle.detectAndParse(delay, ChronoUnit.MILLIS).toMillis();
    }
}
