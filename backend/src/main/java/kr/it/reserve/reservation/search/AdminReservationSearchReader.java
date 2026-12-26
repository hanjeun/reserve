package kr.it.reserve.reservation.search;

import jakarta.persistence.EntityManager;
import kr.it.reserve.member.policy.MemberSearchAccess;
import kr.it.reserve.reservation.retention.ReservationPrivacyPolicy;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
@RequiredArgsConstructor
public class AdminReservationSearchReader {
    private final EntityManager em;
    public record Hit(Long id, String storeName) { }

    public List<Hit> search(String pattern, int limit) {
        MemberSearchAccess.requireWindow(limit);
        var cutoff = ReservationPrivacyPolicy.searchCutoff();
        return em.createQuery("""
                SELECT r.id, s.name FROM Reservation r JOIN r.store s JOIN r.member m
                WHERE r.deletedAt IS NULL AND s.deletedAt IS NULL AND m.deletedAt IS NULL AND
                    (LOWER(s.name) LIKE :pattern ESCAPE '!' OR LOWER(r.reservationCode) LIKE :pattern ESCAPE '!'
                    OR ((r.usageEndsAt > :cutoff OR (r.usageEndsAt IS NULL AND r.reservationDate > :legacy))
                        AND (LOWER(m.name) LIKE :pattern ESCAPE '!' OR LOWER(m.email) LIKE :pattern ESCAPE '!'
                             OR LOWER(r.specialRequest) LIKE :pattern ESCAPE '!')))
                ORDER BY r.id DESC
                """, Hit.class).setParameter("pattern", pattern).setParameter("cutoff", cutoff)
                .setParameter("legacy", cutoff.toLocalDate()).setMaxResults(limit).getResultList();
    }
}
