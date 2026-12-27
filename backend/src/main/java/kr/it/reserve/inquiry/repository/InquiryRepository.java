package kr.it.reserve.inquiry.repository;

import jakarta.persistence.LockModeType;
import kr.it.reserve.inquiry.dto.InquirySummary;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.mailbox.dto.MailPreview;
import kr.it.reserve.mailbox.repository.MailSearchPage;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.Optional;

@Repository
public interface InquiryRepository extends JpaRepository<Inquiry, Long> {

    boolean existsByResendEmailId(String resendEmailId);
    boolean existsByIdAndDeletedAtIsNull(Long id);

    Optional<Inquiry> findByMemberIdAndAiRequestId(Long memberId, String aiRequestId);

    @Query("""
            SELECT COUNT(i) FROM Inquiry i WHERE i.member.id = :memberId AND i.aiRequestId IS NOT NULL
                AND i.createdAt >= :from AND i.createdAt < :to
            """)
    long countAiHandoffs(@Param("memberId") Long memberId, @Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    // 회원별 문의 조회 (페이징) - member는 이미 memberId로 필터링되어 단일이지만 LAZY 초기화 방지
    @Query(value = "SELECT i FROM Inquiry i JOIN FETCH i.member WHERE i.member.id = :memberId AND i.deletedAt IS NULL ORDER BY i.createdAt DESC",
           countQuery = "SELECT COUNT(i) FROM Inquiry i WHERE i.member.id = :memberId AND i.deletedAt IS NULL")
    Page<Inquiry> findByMemberIdOrderByCreatedAtDesc(@Param("memberId") Long memberId, Pageable pageable);

    String ADMIN_SEARCH_ORDER = " ORDER BY i.createdAt DESC, i.id DESC";

    // 전체 문의 조회 (관리자용, 페이징) - 비회원 문의(member=null)도 보존하면서 회원 N+1을 방지
    @Query(value = "SELECT i FROM Inquiry i LEFT JOIN FETCH i.member WHERE i.deletedAt IS NULL" + ADMIN_SEARCH_ORDER,
           countQuery = "SELECT COUNT(i) FROM Inquiry i WHERE i.deletedAt IS NULL")
    Page<Inquiry> findAllByOrderByCreatedAtDesc(Pageable pageable);

    // 분리 보관한 발신 메일이 삭제된 뒤 문의의 답변 사본으로 검색되지 않게 한다.
    String VISIBLE_ANSWER = """
            (LOWER(i.answer) LIKE :pattern ESCAPE '!' AND (
                NOT EXISTS (SELECT 1 FROM SupportMailMessage original
                            WHERE original.inquiry = i AND original.legacyAnswer = false)
                OR EXISTS (SELECT 1 FROM SupportMailMessage original, SupportMailMessage reply
                           WHERE original.inquiry = i AND original.threadKey = reply.threadKey
                             AND reply.sentMail.deletedAt IS NULL AND reply.sentMail.body = i.answer)
            ))
            """;

    String VISIBLE = " WHERE i.deletedAt IS NULL ";
    String EMAIL = "i.resendEmailId IS NOT NULL";
    String SITE = "i.resendEmailId IS NULL";
    String SOURCE = " AND ((:email = true AND " + EMAIL + ") OR (:email = false AND " + SITE + ")) ";
    String MATCH_FIELDS = """
            LOWER(i.title) LIKE :pattern ESCAPE '!'
               OR LOWER(COALESCE(m.email, i.guestEmail)) LIKE :pattern ESCAPE '!'
               OR LOWER(COALESCE(m.name, i.guestName)) LIKE :pattern ESCAPE '!'
               OR LOWER(i.content) LIKE :pattern ESCAPE '!'
               OR
            """ + VISIBLE_ANSWER;
    String ADMIN_MATCH = " AND (" + MATCH_FIELDS + ")";
    String SOURCE_MATCH = " AND (:pattern IS NULL OR " + MATCH_FIELDS + ")";
    String ADMIN_SEARCH = VISIBLE + ADMIN_MATCH;

    // 작성 시각이 없는 이전 문의는 내림차순 마지막에서 ID로 정렬해요.
    String OLDER_MATCHES = """
             AND (:lastId IS NULL OR i.createdAt < :lastTime
               OR (i.createdAt = :lastTime AND i.id < :lastId)
               OR (i.createdAt IS NULL AND (:lastTime IS NOT NULL OR i.id < :lastId)))
            """;

    @Query("SELECT COUNT(i) FROM Inquiry i LEFT JOIN i.member m " + VISIBLE + OLDER_MATCHES + ADMIN_MATCH)
    long countOlderMatches(@Param("pattern") String pattern, @Param("lastTime") LocalDateTime lastTime,
                           @Param("lastId") Long lastId);

    @Query(value = "SELECT i FROM Inquiry i LEFT JOIN FETCH i.member m " + ADMIN_SEARCH + ADMIN_SEARCH_ORDER,
           countQuery = "SELECT COUNT(i) FROM Inquiry i LEFT JOIN i.member m " + ADMIN_SEARCH)
    Page<Inquiry> searchForAdmin(@Param("pattern") String pattern, Pageable pageable);

    String AI_HANDOFF_MATCH = """
            AND i.aiRequestId IS NOT NULL
              AND (:pattern IS NULL OR LOWER(i.title) LIKE :pattern ESCAPE '!'
                   OR LOWER(i.content) LIKE :pattern ESCAPE '!'
                   OR LOWER(m.name) LIKE :pattern ESCAPE '!')
            """;

    String AI_HANDOFF_SEARCH = VISIBLE + AI_HANDOFF_MATCH;

    @Query("SELECT COUNT(i) FROM Inquiry i JOIN i.member m " + VISIBLE + OLDER_MATCHES + AI_HANDOFF_MATCH)
    long countOlderAiMatches(@Param("pattern") String pattern, @Param("lastTime") LocalDateTime lastTime,
                             @Param("lastId") Long lastId);

    @Query(value = "SELECT i FROM Inquiry i JOIN FETCH i.member m " + AI_HANDOFF_SEARCH,
           countQuery = "SELECT COUNT(i) FROM Inquiry i JOIN i.member m " + AI_HANDOFF_SEARCH)
    Page<Inquiry> findAiHandoffs(@Param("pattern") String pattern, Pageable pageable);

    String ADMIN_SUMMARY = "SELECT new kr.it.reserve.inquiry.dto.InquirySummary(i.id, i.category, i.title, "
            + "SUBSTRING(i.content, 1, " + MailPreview.PROBE_LENGTH + "), " + """
                i.status, i.resendEmailId IS NOT NULL, i.aiRequestId IS NOT NULL, m.id,
                CASE WHEN m.id IS NULL THEN i.guestName ELSE m.name END,
                CASE WHEN m.id IS NULL THEN i.guestEmail ELSE m.email END,
                i.createdAt, i.answeredAt)
            FROM Inquiry i
            """;

    @Query(value = ADMIN_SUMMARY + "LEFT JOIN i.member m WHERE i.deletedAt IS NULL" + ADMIN_SEARCH_ORDER,
           countQuery = "SELECT COUNT(i) FROM Inquiry i WHERE i.deletedAt IS NULL")
    Page<InquirySummary> findAdminSummaries(Pageable pageable);

    @Query(ADMIN_SUMMARY + "LEFT JOIN i.member m " + VISIBLE + SOURCE + SOURCE_MATCH + ADMIN_SEARCH_ORDER)
    Slice<InquirySummary> sourceSlice(@Param("email") boolean email, @Param("pattern") String pattern, Pageable pageable);

    @Query("SELECT COUNT(i) FROM Inquiry i LEFT JOIN i.member m " + VISIBLE + SOURCE + OLDER_MATCHES + SOURCE_MATCH)
    long countOlderFromSource(@Param("email") boolean email, @Param("pattern") String pattern,
                              @Param("lastTime") LocalDateTime lastTime, @Param("lastId") Long lastId);

    default Page<InquirySummary> sourceSummaries(boolean email, String pattern, Pageable pageable) {
        return MailSearchPage.of(sourceSlice(email, pattern, pageable), InquirySummary::createdAt, InquirySummary::id,
                (time, id) -> countOlderFromSource(email, pattern, time, id));
    }

    @Query(ADMIN_SUMMARY + "LEFT JOIN i.member m " + ADMIN_SEARCH + ADMIN_SEARCH_ORDER)
    Slice<InquirySummary> searchSummarySlice(@Param("pattern") String pattern, Pageable pageable);

    default Page<InquirySummary> searchAdminSummaries(String pattern, Pageable pageable) {
        return MailSearchPage.of(searchSummarySlice(pattern, pageable), InquirySummary::createdAt, InquirySummary::id,
                (time, id) -> countOlderMatches(pattern, time, id));
    }

    @Query(ADMIN_SUMMARY + "JOIN i.member m " + AI_HANDOFF_SEARCH + ADMIN_SEARCH_ORDER)
    Slice<InquirySummary> findAiSummarySlice(@Param("pattern") String pattern, Pageable pageable);

    default Page<InquirySummary> findAiHandoffSummaries(String pattern, Pageable pageable) {
        return MailSearchPage.of(findAiSummarySlice(pattern, pageable), InquirySummary::createdAt, InquirySummary::id,
                (time, id) -> countOlderAiMatches(pattern, time, id));
    }

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT i FROM Inquiry i WHERE i.id = :id")
    Optional<Inquiry> findByIdForUpdate(@Param("id") Long id);

    // 카테고리별 조회
    Page<Inquiry> findByCategoryAndDeletedAtIsNullOrderByCreatedAtDesc(Inquiry.InquiryCategory category, Pageable pageable);

    // 상태별 조회
    Page<Inquiry> findByStatusAndDeletedAtIsNullOrderByCreatedAtDesc(Inquiry.InquiryStatus status, Pageable pageable);

    // 회원의 미답변 문의 개수
    Long countByMemberIdAndStatusAndDeletedAtIsNull(Long memberId, Inquiry.InquiryStatus status);

    // 전체 미답변 개수 조희를 위한 메서드
    Long countByStatusAndDeletedAtIsNull(Inquiry.InquiryStatus status);

    @Modifying
    @Query("UPDATE Inquiry i SET i.deletedAt = NULL WHERE i.id = :id AND i.deletedAt IS NOT NULL")
    int restoreTrashed(Long id);

    @Modifying
    @Query("DELETE FROM Inquiry i WHERE i.id = :id AND i.deletedAt IS NOT NULL")
    void deleteTrashed(Long id);

}
