package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.assistant.LocalReservationWatchController.Result;
import kr.it.reserve.assistant.LocalWatchPublicationRepository.Notice;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.PayloadApplicationEvent;
import org.springframework.modulith.events.core.DefaultEventPublicationRegistry;
import org.springframework.modulith.events.core.EventPublicationRegistry;
import org.springframework.modulith.events.core.EventPublicationRepository;
import org.springframework.modulith.events.core.PublicationTargetIdentifier;
import org.springframework.modulith.events.core.TargetEventPublication;

import javax.sql.DataSource;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

import static kr.it.reserve.assistant.LocalWatchPublication.DIRECTORY;
import static kr.it.reserve.assistant.LocalWatchPublicationRepository.TARGET;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LocalWatchPublicationTest {
    @TempDir Path directory;

    private final ApplicationContextRunner local = new ApplicationContextRunner()
            .withPropertyValues("spring.profiles.active=local", "reserve.ai.enabled=true", "reserve.ai.offline-only=true")
            .withUserConfiguration(LocalWatchPublication.class);

    private ApplicationContextRunner app() {
        return local.withPropertyValues(DIRECTORY + "=" + directory.toString().replace('\\', '/'));
    }

    @Test
    void onlyAnExplicitOfflineLocalDirectoryActivatesTheListener() {
        local.withPropertyValues(DIRECTORY + "=").run(context -> assertThat(context).doesNotHaveBean(LocalWatchPublication.class));
        for (String property : List.of("spring.profiles.active=prod", "spring.profiles.active=local,blue",
                "spring.profiles.active=local,green", "spring.profiles.active=local,prod",
                "reserve.ai.offline-only=false", "reserve.ai.enabled=false")) {
            app().withPropertyValues(property).run(context -> assertThat(context).doesNotHaveBean(LocalWatchPublication.class));
        }
        assertThat(directory).isEmptyDirectory();
    }

    @Test
    void onlyTerminalResultsAreReceivedAndNoSpringEventIsRepublished() throws Exception {
        app().run(context -> {
            assertThat(context).hasSingleBean(LocalWatchPublication.class).doesNotHaveBean(DataSource.class)
                    .doesNotHaveBean(EventPublicationRegistry.class).doesNotHaveBean(EventPublicationRepository.class);
            var seen = new AtomicInteger();
            context.addApplicationListener(event -> {
                if (event instanceof PayloadApplicationEvent<?> payload && payload.getPayload() instanceof Result) {
                    seen.incrementAndGet();
                }
            });
            for (State state : State.values()) context.publishEvent(new Result(state));
            context.publishEvent(new Result(State.CONFIRMED));
            assertThat(seen.get()).isEqualTo(State.values().length + 1);
        });
        try (var repository = new LocalWatchPublicationRepository(directory.toString())) {
            assertThat(repository.findIncompletePublications()).isEmpty();
            var notices = repository.findCompletedPublications().stream().map(item -> (Notice) item.getEvent()).toList();
            assertThat(notices).extracting(Notice::state).containsExactlyInAnyOrder(State.CONFIRMED, State.CONFIRMED,
                    State.PENDING, State.CHECK_RESULT, State.STOPPED, State.EXPIRED, State.CANCELLED);
            assertThat(notices).extracting(Notice::id).doesNotHaveDuplicates();
        }
    }

    @Test
    void restartCompletesPendingReceiptsOnceWithoutChangingAnEarlierDeliveryOrReplayingTheResult() throws Exception {
        var early = Instant.now().minus(Duration.ofDays(2));
        var beforeReceipt = new Notice(UUID.randomUUID(), State.PENDING);
        var afterReceipt = new Notice(UUID.randomUUID(), State.CHECK_RESULT);
        var completed = new Notice(UUID.randomUUID(), State.STOPPED);
        try (var repository = new LocalWatchPublicationRepository(directory.toString())) {
            var registry = new DefaultEventPublicationRegistry(repository, Clock.fixed(early, ZoneOffset.UTC));
            registry.store(beforeReceipt, Stream.of(TARGET));
            registry.store(afterReceipt, Stream.of(TARGET));
            registry.markProcessing(afterReceipt, TARGET);
            assertThat(repository.receive(afterReceipt, early)).isTrue();
            registry.store(completed, Stream.of(TARGET));
            repository.receive(completed, early);
            registry.markCompleted(completed, TARGET);
            assertThat(registry.findIncompletePublications()).hasSize(2);
        }
        var seen = new AtomicInteger();
        var restart = app().withInitializer(context -> context.addApplicationListener(event -> {
            if (event instanceof PayloadApplicationEvent<?> payload && payload.getPayload() instanceof Result) {
                seen.incrementAndGet();
            }
        }));
        restart.run(context -> assertThat(context).hasNotFailed());
        restart.run(context -> assertThat(context).hasNotFailed());
        assertThat(seen.get()).isZero();
        try (var repository = new LocalWatchPublicationRepository(directory.toString())) {
            assertThat(repository.findIncompletePublications()).isEmpty();
            assertThat(repository.findCompletedPublications()).extracting(TargetEventPublication::getEvent)
                    .containsExactlyInAnyOrder(beforeReceipt, afterReceipt);
            assertThat(repository.receive(afterReceipt, Instant.now())).isFalse();
        }
        var file = directory.resolve("watch-publications").toString().replace('\\', '/');
        try (var connection = DriverManager.getConnection("jdbc:h2:file:" + file + ";IFEXISTS=TRUE;ACCESS_MODE_DATA=r");
             var query = connection.prepareStatement("SELECT * FROM watch_publication WHERE notice_id = ?")) {
            query.setObject(1, afterReceipt.id());
            try (var row = query.executeQuery()) {
                assertThat(row.next()).isTrue();
                assertThat(row.getLong("received_at")).isEqualTo(early.toEpochMilli());
                assertThat(row.getLong("completed_at")).isGreaterThan(early.toEpochMilli());
                assertThat(row.getMetaData().getColumnCount()).isEqualTo(6);
            }
        }
    }

    @Test
    void aBusyDirectoryOrAnUnavailableFileDoesNotStopOtherListenersOrTheNextStartup() throws Exception {
        try (var owner = new LocalWatchPublicationRepository(directory.toString())) {
            app().run(context -> {
                assertThat(context).hasNotFailed();
                context.publishEvent(new Result(State.CONFIRMED));
            });
            assertThat(owner.findIncompletePublications()).isEmpty();
            assertThat(owner.findCompletedPublications()).isEmpty();
        }
        var file = Files.writeString(directory.resolve("not-a-directory"), "unchanged");
        local.withPropertyValues(DIRECTORY + "=" + file.toString().replace('\\', '/')).run(context -> {
            assertThat(context).hasNotFailed();
            context.publishEvent(new Result(State.STOPPED));
        });
        assertThat(Files.readString(file)).isEqualTo("unchanged");
        app().run(context -> context.publishEvent(new Result(State.PENDING)));
        try (var recovered = new LocalWatchPublicationRepository(directory.toString())) {
            assertThat(recovered.findCompletedPublications()).hasSize(1);
        }
    }

    @Test
    void rejectsUnexpectedPayloadsTargetsAndDatabaseOptionsBeforeStorage() throws Exception {
        assertThatThrownBy(() -> new LocalWatchPublicationRepository(directory + ";AUTO_SERVER=TRUE"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new LocalWatchPublicationRepository("relative")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Notice(UUID.randomUUID(), State.WAITING)).isInstanceOf(IllegalArgumentException.class);
        assertThat(directory).isEmptyDirectory();
        try (var repository = new LocalWatchPublicationRepository(directory.toString())) {
            var registry = new DefaultEventPublicationRegistry(repository, Clock.systemUTC());
            assertThatThrownBy(() -> registry.store(new Result(State.STOPPED), Stream.of(TARGET)))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> registry.store(new Notice(UUID.randomUUID(), State.STOPPED),
                    Stream.of(PublicationTargetIdentifier.of("other")))).isInstanceOf(IllegalArgumentException.class);
            assertThat(registry.findIncompletePublications()).isEmpty();
        }
    }
}
