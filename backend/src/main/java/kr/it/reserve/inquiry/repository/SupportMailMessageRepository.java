package kr.it.reserve.inquiry.repository;

import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.entity.SupportMailMessage;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface SupportMailMessageRepository extends JpaRepository<SupportMailMessage, Long> {
    interface Link {
        String getThreadKey();
        String getMessageId();
        String getReferencesHeader();
    }

    interface Position extends Link {
        Long getId();
        LocalDateTime getEventAt();
    }

    interface PeerLink extends Link {
        String getPeer();
    }

    Optional<Position> findByInquiryId(Long inquiryId);
    Optional<Position> findBySentMailId(Long sentMailId);
    Optional<Position> findByThreadKeyAndId(String threadKey, Long id);

    @Query("""
            SELECT m.threadKey AS threadKey, m.messageId AS messageId, m.referencesHeader AS referencesHeader,
                   COALESCE(i.guestEmail, s.toEmail) AS peer
            FROM SupportMailMessage m LEFT JOIN m.inquiry i LEFT JOIN m.sentMail s
            WHERE m.messageId IN :ids AND
               ((s.id IS NULL AND i.resendEmailId IS NOT NULL AND i.deletedAt IS NULL AND LOWER(i.guestEmail) = LOWER(:sender))
                OR (i.id IS NULL AND s.id IS NOT NULL AND s.deletedAt IS NULL AND LOWER(s.toEmail) = LOWER(:sender)))
            """)
    List<PeerLink> findLinks(@Param("sender") String sender, @Param("ids") Collection<String> ids, Pageable limit);

    @Query("""
            SELECT i FROM Inquiry i WHERE i.deletedAt IS NULL AND i.resendEmailId IS NOT NULL
              AND LOWER(i.guestEmail) = LOWER(:sender) AND i.inboundMessageId IN :ids AND i.id <> :current
              AND NOT EXISTS (SELECT 1 FROM SupportMailMessage m WHERE m.inquiry = i)
            """)
    List<Inquiry> findLegacyParents(@Param("sender") String sender, @Param("ids") Collection<String> ids,
                                    @Param("current") Long current, Pageable limit);

    String VISIBLE = """
            WHERE m.threadKey = :thread AND
               ((s.id IS NULL AND i.id IS NOT NULL AND i.deletedAt IS NULL)
                OR (i.id IS NULL AND s.id IS NOT NULL AND s.deletedAt IS NULL))
            """;
    String BODY = """
            SELECT m FROM SupportMailMessage m LEFT JOIN FETCH m.inquiry i LEFT JOIN FETCH i.member
              LEFT JOIN FETCH m.sentMail s
            """ + VISIBLE;
    String IDS = "SELECT m.id FROM SupportMailMessage m LEFT JOIN m.inquiry i LEFT JOIN m.sentMail s " + VISIBLE;

    @Query(BODY + " ORDER BY m.eventAt DESC, m.id DESC")
    Slice<SupportMailMessage> visible(@Param("thread") String thread, Pageable page);

    @Query(IDS + """
            AND (m.eventAt < :time OR (m.eventAt = :time AND m.id < :id))
            ORDER BY m.eventAt DESC, m.id DESC
            """)
    List<Long> olderIds(@Param("thread") String thread, @Param("time") LocalDateTime time,
                        @Param("id") long id, Pageable limit);

    @Query(IDS + """
            AND (m.eventAt > :time OR (m.eventAt = :time AND m.id > :id))
            ORDER BY m.eventAt, m.id
            """)
    List<Long> newerIds(@Param("thread") String thread, @Param("time") LocalDateTime time,
                        @Param("id") long id, Pageable limit);

    @Query(BODY + " AND m.id IN :ids ORDER BY m.eventAt, m.id")
    List<SupportMailMessage> matching(@Param("thread") String thread, @Param("ids") Collection<Long> ids);
}
