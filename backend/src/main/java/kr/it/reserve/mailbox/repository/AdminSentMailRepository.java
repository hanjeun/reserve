package kr.it.reserve.mailbox.repository;

import kr.it.reserve.mailbox.dto.AdminSentMailSummary;
import kr.it.reserve.mailbox.dto.MailPreview;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;

public interface AdminSentMailRepository extends JpaRepository<AdminSentMail, Long> {

    /**
     * 전량 조회. 휴지통·배치처럼 "전부가 필요한" 곳에서만 쓴다.
     * 메일함 목록은 {@link #findAdminSummaries(Pageable)}로 미리보기만 읽어요.
     */
    List<AdminSentMail> findByDeletedAtIsNullOrderBySentAtDesc();

    String ADMIN_SEARCH_ORDER = " ORDER BY m.sentAt DESC, m.id DESC";
    String VISIBLE = " WHERE m.deletedAt IS NULL ";
    String ADMIN_MATCH = """
            AND (LOWER(m.toEmail) LIKE :pattern ESCAPE '!'
               OR LOWER(m.subject) LIKE :pattern ESCAPE '!'
               OR LOWER(m.body) LIKE :pattern ESCAPE '!')
            """;

    String ADMIN_SEARCH = VISIBLE + ADMIN_MATCH;

    @Query("SELECT m FROM AdminSentMail m WHERE m.deletedAt IS NULL" + ADMIN_SEARCH_ORDER)
    Page<AdminSentMail> findByDeletedAtIsNullOrderBySentAtDesc(Pageable pageable);

    @Query("SELECT COUNT(m) FROM AdminSentMail m " + VISIBLE + """
            AND (:lastId IS NULL OR m.sentAt < :lastTime OR (m.sentAt = :lastTime AND m.id < :lastId))
            """ + ADMIN_MATCH)
    long countOlderMatches(@Param("pattern") String pattern, @Param("lastTime") LocalDateTime lastTime,
                           @Param("lastId") Long lastId);

    @Query(value = "SELECT m FROM AdminSentMail m " + ADMIN_SEARCH + ADMIN_SEARCH_ORDER,
           countQuery = "SELECT COUNT(m) FROM AdminSentMail m " + ADMIN_SEARCH)
    Page<AdminSentMail> searchForAdmin(@Param("pattern") String pattern, Pageable pageable);

    String ADMIN_SUMMARY = "SELECT new kr.it.reserve.mailbox.dto.AdminSentMailSummary(m.id, m.toEmail, m.subject, "
            + "SUBSTRING(m.body, 1, " + MailPreview.PROBE_LENGTH + "), m.sentAt) FROM AdminSentMail m ";

    @Query(value = ADMIN_SUMMARY + "WHERE m.deletedAt IS NULL" + ADMIN_SEARCH_ORDER,
           countQuery = "SELECT COUNT(m) FROM AdminSentMail m WHERE m.deletedAt IS NULL")
    Page<AdminSentMailSummary> findAdminSummaries(Pageable pageable);

    @Query(ADMIN_SUMMARY + ADMIN_SEARCH + ADMIN_SEARCH_ORDER)
    Slice<AdminSentMailSummary> searchSummarySlice(@Param("pattern") String pattern, Pageable pageable);

    default Page<AdminSentMailSummary> searchAdminSummaries(String pattern, Pageable pageable) {
        return MailSearchPage.of(searchSummarySlice(pattern, pageable), AdminSentMailSummary::sentAt,
                AdminSentMailSummary::id, (time, id) -> countOlderMatches(pattern, time, id));
    }

    @Modifying
    @Query("UPDATE AdminSentMail m SET m.deletedAt = NULL WHERE m.id = :id")
    void restoreById(Long id);

}
