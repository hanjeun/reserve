package kr.it.reserve.assistant;

import jakarta.annotation.PreDestroy;
import kr.it.reserve.assistant.LocalReservationWatchController.Result;
import kr.it.reserve.assistant.LocalWatchPublicationRepository.Notice;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.modulith.events.core.DefaultEventPublicationRegistry;
import org.springframework.modulith.events.core.EventPublicationRegistry;
import org.springframework.modulith.events.core.TargetEventPublication;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import java.util.stream.Stream;

import static kr.it.reserve.assistant.LocalWatchPublicationRepository.TARGET;

/** 미완료된 로컬 수신 기록만 복구해요. 신청과 원래 Spring 이벤트는 다시 실행하지 않아요. */
@Component
@Conditional({AiAssistantAccess.LocalAutomation.class, LocalWatchPublication.Configured.class})
final class LocalWatchPublication {
    static final String DIRECTORY = "reserve.ai.watch-publication-directory";
    private static final Logger LOG = LoggerFactory.getLogger(LocalWatchPublication.class);
    private static final Duration KEEP = Duration.ofDays(1);
    private final Clock clock = Clock.systemUTC();
    private LocalWatchPublicationRepository repository;
    private EventPublicationRegistry registry;

    static final class Configured implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return !context.getEnvironment().getProperty(DIRECTORY, "").isBlank();
        }
    }

    LocalWatchPublication(Environment environment) {
        try {
            repository = new LocalWatchPublicationRepository(environment.getRequiredProperty(DIRECTORY));
            registry = new DefaultEventPublicationRegistry(repository, clock);
            registry.deleteCompletedPublicationsOlderThan(KEEP);
            registry.processIncompletePublications(item -> item.getEvent() instanceof Notice, this::deliver, null);
        } catch (IOException | RuntimeException unavailable) {
            disable(unavailable);
        }
    }

    @EventListener
    public synchronized void finished(Result result) {
        if (registry == null || !Notice.terminal(result.state())) return;
        try {
            var notice = new Notice(UUID.randomUUID(), result.state());
            var saved = registry.store(notice, Stream.of(TARGET)).iterator().next();
            deliver(saved);
            registry.deleteCompletedPublicationsOlderThan(KEEP);
        } catch (RuntimeException unavailable) {
            disable(unavailable);
        }
    }

    private void deliver(TargetEventPublication publication) {
        var notice = (Notice) publication.getEvent();
        registry.markProcessing(notice, TARGET);
        if (repository.receive(notice, clock.instant())) {
            LOG.debug("Local watch receipt recorded: state={}", notice.state());
        }
        registry.markCompleted(notice, TARGET);
    }

    private void disable(Exception failure) {
        LOG.warn("Local watch receipts unavailable: type={}", failure.getClass().getSimpleName());
        close();
    }

    @PreDestroy
    synchronized void close() {
        registry = null;
        try {
            if (repository != null) repository.close();
        } catch (IOException | RuntimeException failure) {
            LOG.warn("Local watch receipt cleanup failed: type={}", failure.getClass().getSimpleName());
        } finally {
            repository = null;
        }
    }
}
