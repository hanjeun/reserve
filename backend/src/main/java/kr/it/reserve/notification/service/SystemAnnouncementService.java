package kr.it.reserve.notification.service;

import kr.it.reserve.config.updates.EntityUpdates;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.ImageThumbnail;
import kr.it.reserve.file.util.JpegOrientation;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.member.entity.Member;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.stream.Collectors;

@Service
public class SystemAnnouncementService {
    public static final int PAGE_SIZE = 10;
    public static final int MAX_PHOTOS = 3;
    public static final long MAX_PHOTO_BYTES = 7L * 1024 * 1024;
    private static final String ELIGIBLE = "deleted_at IS NULL AND terms_agreed = TRUE AND "
            + "(status = 'ACTIVE' OR (status = 'SUSPENDED' AND suspended_until < :localNow))";
    private final JdbcClient jdbc;
    private final TransactionTemplate write;
    private final EntityUpdates updates;
    private final boolean enabled;
    private final Semaphore mediaWrites = new Semaphore(2);

    public SystemAnnouncementService(JdbcClient jdbc, PlatformTransactionManager transactions, EntityUpdates updates,
            @Value("${reserve.chat.announcements-enabled:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.write = new TransactionTemplate(transactions);
        this.updates = updates;
        this.enabled = enabled;
    }

    public enum Audience { SELF, ALL_MEMBERS }
    public record Preview(boolean enabled, Audience audience, long recipients) {}
    private record Published(long id, long recipients, Audience audience, String fingerprint) {}
    public record Confirmation(long id, long recipients) {}
    public record Photo(int position, String url, String thumbnailUrl, int width, int height) {}
    public record Item(long id, String content, Instant createdAt, boolean read, List<Photo> photos) {}
    public record Page(List<Item> items, Long nextBefore) {}
    public record Image(byte[] bytes, String contentType) {}
    private record PreparedPhoto(byte[] original, byte[] thumbnail, String contentType, int width, int height) {}
    private record PhotoRow(long noticeId, Photo photo) {}

    public Preview preview(Member actor, Audience audience) {
        requireAdmin(actor);
        return new Preview(enabled, audience, enabled ? eligible("SELECT COUNT(*) FROM member WHERE ", actor, audience).query(Long.class).single() : 0);
    }

    public Confirmation publish(Member actor, Audience audience, long expectedRecipients, UUID requestId,
            String content, List<MultipartFile> files) {
        requireAdmin(actor);
        requireEnabled();
        String message = content == null ? "" : content.strip();
        if (message.length() > 2000 || message.isEmpty() && files.isEmpty())
            throw new ChatException("공지 내용이나 사진을 입력해주세요.", HttpStatus.BAD_REQUEST);
        if (files.size() > MAX_PHOTOS || files.stream().mapToLong(MultipartFile::getSize).sum() > MAX_PHOTO_BYTES)
            throw new ChatException("사진은 최대 3장, 합계 7MB까지 첨부할 수 있어요.", HttpStatus.PAYLOAD_TOO_LARGE);
        boolean media = !files.isEmpty();
        if (media && !mediaWrites.tryAcquire()) throw new ChatException("잠시 후 사진을 다시 보내주세요.", HttpStatus.TOO_MANY_REQUESTS);
        try {
            List<PreparedPhoto> photos = files.stream().map(SystemAnnouncementService::prepare).toList();
            String fingerprint = fingerprint(message, photos);
            return write.execute(status -> persist(actor, audience, expectedRecipients, requestId, message, photos, fingerprint));
        } finally {
            if (media) mediaWrites.release();
        }
    }

    private Confirmation persist(Member actor, Audience audience, long expected, UUID requestId, String content,
            List<PreparedPhoto> photos, String fingerprint) {
        eligible("SELECT member_id FROM member WHERE ", actor, Audience.SELF, " AND role = 'ADMIN' AND account_recovery_digest IS NULL FOR UPDATE")
                .query(Long.class).optional().orElseThrow(SystemAnnouncementService::forbidden);
        var prior = jdbc.sql("SELECT id, recipient_count AS recipients, audience, fingerprint FROM system_announcement WHERE author_id = :author AND request_id = :request")
                .param("author", actor.getId()).param("request", requestId.toString()).query(Published.class).optional();
        if (prior.isPresent()) {
            var saved = prior.get();
            if (saved.audience() != audience || saved.recipients() != expected || !saved.fingerprint().equals(fingerprint))
                throw new ChatException("같은 발송 요청의 내용이 달라요. 다시 확인해주세요.", HttpStatus.CONFLICT);
            return new Confirmation(saved.id(), saved.recipients());
        }

        var key = new GeneratedKeyHolder();
        jdbc.sql("""
                INSERT INTO system_announcement (author_id, request_id, fingerprint, audience, recipient_count, content, published_at)
                VALUES (:author, :request, :fingerprint, :audience, :expected, :content, :now)
                """).param("author", actor.getId()).param("request", requestId.toString()).param("fingerprint", fingerprint)
                .param("audience", audience.name()).param("expected", expected).param("content", content)
                .param("now", LocalDateTime.now(ZoneOffset.UTC)).update(key, "id");
        long id = key.getKey().longValue();
        int recipients = eligible("INSERT INTO system_announcement_recipient (member_id, announcement_id) "
                + "SELECT member_id, :notice FROM member WHERE ", actor, audience).param("notice", id).update();
        if (recipients == 0 || recipients != expected)
            throw new ChatException("발송 대상 수가 바뀌었어요. 대상을 다시 확인해주세요.", HttpStatus.CONFLICT);

        for (int index = 0; index < photos.size(); index++) {
            var photo = photos.get(index);
            jdbc.sql("""
                    INSERT INTO system_announcement_photo (announcement_id, position, content_type, width, height, original, thumbnail)
                    VALUES (:notice, :position, :type, :width, :height, :original, :thumbnail)
                    """).param("notice", id).param("position", index).param("type", photo.contentType())
                    .param("width", photo.width()).param("height", photo.height())
                    .param("original", photo.original()).param("thumbnail", photo.thumbnail()).update();
        }
        var domain = audience == Audience.SELF ? EntityUpdates.Domain.SYSTEM_NOTIFICATION : EntityUpdates.Domain.SYSTEM_ANNOUNCEMENT;
        updates.publish(domain, 0L, null, null, EntityUpdates.Operation.INVALIDATED, false,
                audience == Audience.SELF ? Set.of(actor.getId()) : Set.of(), false);
        return new Confirmation(id, recipients);
    }

    public Page inbox(Member reader, Long before) {
        if (!enabled || !eligible(reader)) return new Page(List.of(), null);
        var rows = jdbc.sql("""
                SELECT a.id, a.content, a.published_at, r.read_at
                FROM system_announcement_recipient r JOIN system_announcement a ON a.id = r.announcement_id
                WHERE r.member_id = :member AND r.announcement_id < :before
                ORDER BY r.announcement_id DESC LIMIT :limit
                """).param("member", reader.getId()).param("before", before == null ? Long.MAX_VALUE : before)
                .param("limit", PAGE_SIZE + 1).query((rs, row) -> new Item(rs.getLong("id"), rs.getString("content"),
                        rs.getObject("published_at", LocalDateTime.class).toInstant(ZoneOffset.UTC), rs.getObject("read_at") != null, List.of())).list();
        List<Item> page = rows.stream().limit(PAGE_SIZE).toList();
        if (page.isEmpty()) return new Page(List.of(), null);
        Map<Long, List<Photo>> photos = jdbc.sql("""
                SELECT announcement_id, position, width, height FROM system_announcement_photo
                WHERE announcement_id IN (:ids) ORDER BY announcement_id, position
                """).param("ids", page.stream().map(Item::id).toList()).query((rs, row) -> {
                    long id = rs.getLong("announcement_id");
                    int position = rs.getInt("position");
                    String url = "/api/chat/notifications/announcements/" + id + "/photos/" + position;
                    return new PhotoRow(id, new Photo(position, url, url + "/thumbnail", rs.getInt("width"), rs.getInt("height")));
                }).list().stream().collect(Collectors.groupingBy(PhotoRow::noticeId, Collectors.mapping(PhotoRow::photo, Collectors.toList())));
        return new Page(page.stream().map(item -> new Item(item.id(), item.content(), item.createdAt(), item.read(),
                photos.getOrDefault(item.id(), List.of()))).toList(), rows.size() > PAGE_SIZE ? page.getLast().id() : null);
    }

    public long unread(Member reader) {
        if (!enabled || !eligible(reader)) return 0;
        return jdbc.sql("SELECT COUNT(*) FROM system_announcement_recipient WHERE member_id = :member AND read_at IS NULL")
                .param("member", reader.getId()).query(Long.class).single();
    }

    public int markRead(Member reader, List<Long> ids) {
        if (!enabled || !eligible(reader) || ids.isEmpty()) return 0;
        return jdbc.sql("""
                UPDATE system_announcement_recipient SET read_at = :now
                WHERE member_id = :member AND announcement_id IN (:ids) AND read_at IS NULL
                """).param("now", LocalDateTime.now(ZoneOffset.UTC)).param("member", reader.getId()).param("ids", ids).update();
    }

    public Image readImage(Member reader, long id, int position, boolean thumbnail) {
        requireEnabled();
        if (!eligible(reader)) throw notFound();
        return jdbc.sql("SELECT p.content_type, p." + (thumbnail ? "thumbnail" : "original") + " AS bytes " + """
                FROM system_announcement_photo p JOIN system_announcement_recipient r ON p.announcement_id = r.announcement_id
                WHERE r.member_id = :member AND p.announcement_id = :id AND p.position = :position
                """).param("member", reader.getId()).param("id", id).param("position", position)
                .query((rs, row) -> new Image(rs.getBytes("bytes"), thumbnail ? "image/jpeg" : rs.getString("content_type")))
                .optional().orElseThrow(SystemAnnouncementService::notFound);
    }

    private JdbcClient.StatementSpec eligible(String sql, Member actor, Audience audience, String suffix) {
        var statement = jdbc.sql(sql + ELIGIBLE + (audience == Audience.SELF ? " AND member_id = :actor" : "") + suffix)
                .param("localNow", LocalDateTime.now());
        return audience == Audience.SELF ? statement.param("actor", actor.getId()) : statement;
    }

    private JdbcClient.StatementSpec eligible(String sql, Member actor, Audience audience) {
        return eligible(sql, actor, audience, "");
    }

    private static PreparedPhoto prepare(MultipartFile file) {
        return ImageFileValidator.withProcessingSlot(() -> {
            var image = ImageFileValidator.inspect(file);
            int orientation = JpegOrientation.read(image.bytes());
            try {
                return new PreparedPhoto(image.bytes(), ImageThumbnail.create(image.bytes(), orientation, 320), image.contentType(),
                        orientation >= 5 ? image.height() : image.width(), orientation >= 5 ? image.width() : image.height());
            } catch (IllegalArgumentException invalid) {
                throw new ChatException("작은 사진을 만들 수 없어요.", HttpStatus.UNPROCESSABLE_ENTITY);
            }
        });
    }

    private static String fingerprint(String content, List<PreparedPhoto> photos) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            byte[] text = digest.digest(content.getBytes(StandardCharsets.UTF_8));
            var all = MessageDigest.getInstance("SHA-256");
            all.update(text);
            for (var photo : photos) all.update(digest.digest(photo.original()));
            return HexFormat.of().formatHex(all.digest());
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    private void requireEnabled() { if (!enabled) throw notFound(); }
    private static boolean eligible(Member actor) { return !actor.isDeleted() && !actor.isSuspended() && !actor.isAccountProtected() && actor.isTermsAgreed(); }
    private static void requireAdmin(Member actor) { if (!eligible(actor) || !actor.isAdmin()) throw forbidden(); }
    private static ChatException forbidden() { return new ChatException("관리자 계정에서 공지를 보낼 수 있어요.", HttpStatus.FORBIDDEN); }
    private static ChatException notFound() { return new ChatException("공지를 찾을 수 없어요.", HttpStatus.NOT_FOUND); }
}
