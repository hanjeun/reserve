package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalReservationWatch.State;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.modulith.events.core.EventPublicationRepository;
import org.springframework.modulith.events.core.PublicationTargetIdentifier;
import org.springframework.modulith.events.core.TargetEventPublication;

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** 앱의 DataSource와 공유하지 않는 로컬 수신 기록이에요. 두 UUID는 발행과 수신 전용이에요. */
final class LocalWatchPublicationRepository implements EventPublicationRepository, AutoCloseable {
    static final PublicationTargetIdentifier TARGET = PublicationTargetIdentifier.of("watch.local.receipt");
    private final FileChannel owner;
    private final SingleConnectionDataSource source;
    private final JdbcTemplate jdbc;

    record Notice(UUID id, State state) {
        Notice {
            if (id == null || id.version() != 4 || !terminal(state)) {
                throw new IllegalArgumentException("Invalid local watch outcome");
            }
        }

        static boolean terminal(State state) {
            return switch (state) {
                case CONFIRMED, PENDING, CHECK_RESULT, CANCELLED, EXPIRED, STOPPED -> true;
                case null, default -> false;
            };
        }
    }

    LocalWatchPublicationRepository(String directory) throws IOException {
        var path = Path.of(directory);
        if (!path.isAbsolute() || directory.contains(";") || directory.startsWith("\\\\") || directory.startsWith("//")) {
            throw new IllegalArgumentException("Invalid local watch directory");
        }
        var root = Files.createDirectories(path).toRealPath();
        if (root.toString().contains(";") || Files.isSymbolicLink(root.resolve("watch-publications.mv.db"))) {
            throw new IllegalArgumentException("Invalid local watch storage");
        }
        owner = FileChannel.open(root.resolve("watch-publications.owner"), StandardOpenOption.CREATE,
                StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
        try {
            if (owner.tryLock() == null) throw new IOException("Local watch storage busy");
            var url = "jdbc:h2:file:" + root.resolve("watch-publications").toString().replace('\\', '/')
                    + ";DB_CLOSE_ON_EXIT=FALSE;WRITE_DELAY=0;LOCK_TIMEOUT=250;TRACE_LEVEL_FILE=0";
            source = new SingleConnectionDataSource(url, true);
            jdbc = new JdbcTemplate(source);
            try {
                jdbc.execute("""
                        CREATE TABLE IF NOT EXISTS watch_publication (
                            id UUID PRIMARY KEY, notice_id UUID UNIQUE NOT NULL, outcome VARCHAR(16) NOT NULL,
                            published_at BIGINT NOT NULL, received_at BIGINT, completed_at BIGINT,
                            CHECK (completed_at IS NULL OR received_at IS NOT NULL))
                        """);
            } catch (RuntimeException unavailable) {
                source.close();
                throw unavailable;
            }
        } catch (IOException | RuntimeException unavailable) {
            owner.close();
            throw unavailable;
        }
    }

    @Override
    public TargetEventPublication create(TargetEventPublication publication) {
        if (!(publication.getEvent() instanceof Notice notice) || !publication.isIdentifiedBy(TARGET)) {
            throw new IllegalArgumentException("Unexpected local watch publication");
        }
        jdbc.update("INSERT INTO watch_publication (id, notice_id, outcome, published_at) VALUES (?, ?, ?, ?)",
                publication.getIdentifier(), notice.id(), notice.state().name(), publication.getPublicationDate().toEpochMilli());
        return publication;
    }

    // 수신 직후 완료 표시 전에 종료돼도 처음 받은 시각을 덮어쓰지 않아요.
    boolean receive(Notice notice, Instant when) {
        return jdbc.update("UPDATE watch_publication SET received_at = ? WHERE notice_id = ? AND outcome = ? AND received_at IS NULL",
                when.toEpochMilli(), notice.id(), notice.state().name()) == 1;
    }

    @Override
    public void markCompleted(UUID id, Instant when) {
        jdbc.update("UPDATE watch_publication SET completed_at = ? WHERE id = ? AND completed_at IS NULL",
                when.toEpochMilli(), id);
    }

    @Override
    public void markCompleted(Object event, PublicationTargetIdentifier target, Instant when) {
        findIncompletePublicationsByEventAndTargetIdentifier(event, target)
                .ifPresent(publication -> markCompleted(publication.getIdentifier(), when));
    }

    @Override
    public List<TargetEventPublication> findIncompletePublications() {
        return jdbc.query("SELECT * FROM watch_publication WHERE completed_at IS NULL ORDER BY published_at", Row::new);
    }

    @Override
    public List<TargetEventPublication> findIncompletePublicationsPublishedBefore(Instant when) {
        return jdbc.query("SELECT * FROM watch_publication WHERE completed_at IS NULL AND published_at < ? ORDER BY published_at",
                Row::new, when.toEpochMilli());
    }

    @Override
    public Optional<TargetEventPublication> findIncompletePublicationsByEventAndTargetIdentifier(Object event,
                                                                                               PublicationTargetIdentifier target) {
        if (!TARGET.equals(target) || !(event instanceof Notice notice)) return Optional.empty();
        return jdbc.<TargetEventPublication>query("SELECT * FROM watch_publication WHERE completed_at IS NULL AND notice_id = ? AND outcome = ?",
                Row::new, notice.id(), notice.state().name()).stream().findFirst();
    }

    @Override
    public List<TargetEventPublication> findCompletedPublications() {
        return jdbc.query("SELECT * FROM watch_publication WHERE completed_at IS NOT NULL ORDER BY completed_at", Row::new);
    }

    @Override
    public void deletePublications(List<UUID> ids) {
        ids.forEach(id -> jdbc.update("DELETE FROM watch_publication WHERE id = ?", id));
    }

    @Override
    public void deleteCompletedPublications() {
        jdbc.update("DELETE FROM watch_publication WHERE completed_at IS NOT NULL");
    }

    @Override
    public void deleteCompletedPublicationsBefore(Instant when) {
        jdbc.update("DELETE FROM watch_publication WHERE completed_at < ?", when.toEpochMilli());
    }

    @Override
    public void close() throws IOException {
        try {
            source.close();
        } finally {
            owner.close();
        }
    }

    private static final class Row implements TargetEventPublication {
        private final UUID id;
        private final Notice notice;
        private final Instant published;
        private Instant completed;

        Row(ResultSet result, int row) throws SQLException {
            id = result.getObject("id", UUID.class);
            notice = new Notice(result.getObject("notice_id", UUID.class), State.valueOf(result.getString("outcome")));
            published = Instant.ofEpochMilli(result.getLong("published_at"));
            var timestamp = result.getObject("completed_at", Long.class);
            completed = timestamp == null ? null : Instant.ofEpochMilli(timestamp);
        }

        @Override public UUID getIdentifier() { return id; }
        @Override public Object getEvent() { return notice; }
        @Override public PublicationTargetIdentifier getTargetIdentifier() { return TARGET; }
        @Override public Instant getPublicationDate() { return published; }
        @Override public Optional<Instant> getCompletionDate() { return Optional.ofNullable(completed); }
        @Override public void markCompleted(Instant when) { completed = when; }
        @Override public Status getStatus() { return completed == null ? Status.PUBLISHED : Status.COMPLETED; }
        @Override public Instant getLastResubmissionDate() { return null; }
        @Override public int getCompletionAttempts() { return 0; }
    }
}
