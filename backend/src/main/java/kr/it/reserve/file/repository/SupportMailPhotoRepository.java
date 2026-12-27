package kr.it.reserve.file.repository;

import kr.it.reserve.file.entity.SupportMailPhoto;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface SupportMailPhotoRepository extends JpaRepository<SupportMailPhoto, Long> {
    String IMAGE_ONLY = " AND p.contentType IN ('image/jpeg', 'image/png', 'image/webp') ";

    @Query("SELECT p.id FROM SupportMailPhoto p WHERE p.inquiryId = :id" + IMAGE_ONLY + "ORDER BY p.id")
    List<Long> findInquiryPhotoIds(Long id);

    @Query("SELECT p.id FROM SupportMailPhoto p WHERE p.sentMailId = :id" + IMAGE_ONLY + "ORDER BY p.id")
    List<Long> findSentPhotoIds(Long id);

    interface AttachmentRow {
        Long getParentId();
        Long getId();
        String getFilename();
        String getContentType();
        Long getByteCount();
        String getContentId();
    }

    // 목록에서는 바이너리를 읽어 애플리케이션으로 전송하지 않는다.
    String FILE_FIELDS = """
            p.id AS id, p.filename AS filename, p.content_type AS contentType,
            OCTET_LENGTH(p.content) AS byteCount, p.content_id AS contentId
            """;

    @Query(value = "SELECT i.inquiry_id AS parentId, " + FILE_FIELDS + """
            FROM inquiry i LEFT JOIN support_mail_photo p ON p.inquiry_id = i.inquiry_id
            WHERE i.inquiry_id IN (:ids) AND i.deleted_at IS NULL ORDER BY p.id
            """, nativeQuery = true)
    List<AttachmentRow> listReceived(Collection<Long> ids);

    @Query(value = "SELECT m.id AS parentId, " + FILE_FIELDS + """
            FROM admin_sent_mail m LEFT JOIN support_mail_photo p ON p.sent_mail_id = m.id
            WHERE m.id IN (:ids) AND m.deleted_at IS NULL ORDER BY p.id
            """, nativeQuery = true)
    List<AttachmentRow> listSent(Collection<Long> ids);

    @Query(value = """
            SELECT p.* FROM support_mail_photo p JOIN inquiry i ON i.inquiry_id = p.inquiry_id
            WHERE p.id = :id AND i.inquiry_id = :inquiryId AND i.deleted_at IS NULL
            """, nativeQuery = true)
    Optional<SupportMailPhoto> findByIdAndInquiryId(Long id, Long inquiryId);

    @Query(value = """
            SELECT p.* FROM support_mail_photo p JOIN admin_sent_mail m ON m.id = p.sent_mail_id
            WHERE p.id = :id AND m.id = :sentMailId AND m.deleted_at IS NULL
            """, nativeQuery = true)
    Optional<SupportMailPhoto> findByIdAndSentMailId(Long id, Long sentMailId);
}
