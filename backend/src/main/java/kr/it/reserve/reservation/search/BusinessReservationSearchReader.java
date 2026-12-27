package kr.it.reserve.reservation.search;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.reservation.retention.ReservationPrivacyPolicy;
import kr.it.reserve.reservation.service.ReservationNoShowRestriction;
import kr.it.reserve.store.search.OwnedStoreSearch;
import kr.it.reserve.store.search.OwnedStoreSearch.Hit;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
public class BusinessReservationSearchReader {
    @PersistenceContext private EntityManager em;

    private static final String OWNED = """
            FROM Reservation r JOIN r.store s JOIN s.owner viewer JOIN r.member m
            WHERE r.deletedAt IS NULL AND m.deletedAt IS NULL AND
            """ + OwnedStoreSearch.VISIBLE;
    private static final String VISIBLE_MEMBER = """
            (r.usageEndsAt > :cutoff OR (r.usageEndsAt IS NULL AND r.reservationDate > :legacyCutoff))
            """;
    private static final String ORDER_BY_STORE = " GROUP BY s.id, s.name ORDER BY MAX(r.id) DESC";

    public List<Hit> reservations(Long ownerId, String pattern, int limit, boolean noShows) {
        var cutoff = ReservationPrivacyPolicy.searchCutoff();
        // 노쇼 관리에는 전체 상태가 없어 같은 가게에서 일치한 상태 중 확인이 필요한 예약을 먼저 열어요.
        var query = em.createQuery("""
                SELECT s.id, s.name, CASE WHEN MAX(CASE WHEN r.status = 'UNCONFIRMED' THEN 1 ELSE 0 END) = 1
                                          THEN 'UNCONFIRMED' ELSE 'NO_SHOW' END
                """ + OWNED + """
                  AND (:noShows = false OR r.status IN ('UNCONFIRMED', 'NO_SHOW'))
                  AND (LOWER(s.name) LIKE :keyword ESCAPE '!' OR LOWER(r.reservationCode) LIKE :keyword ESCAPE '!'
                       OR (
                """ + VISIBLE_MEMBER + """
                         AND (LOWER(m.name) LIKE :keyword ESCAPE '!' OR LOWER(m.email) LIKE :keyword ESCAPE '!'
                              OR LOWER(r.specialRequest) LIKE :keyword ESCAPE '!')))
                """ + ORDER_BY_STORE, Hit.class).setParameter("noShows", noShows)
                .setParameter("cutoff", cutoff).setParameter("legacyCutoff", cutoff.toLocalDate());
        return OwnedStoreSearch.bind(query, ownerId, pattern, limit).getResultList();
    }

    public List<Hit> customers(Long ownerId, String pattern, String term, int limit) {
        // 고객 관리의 레거시 예약은 날짜가 아니라 가게 예약 방식과 저장된 이용 시간으로 종료 시각을 복원해요.
        var query = em.createQuery("SELECT s.id, s.name " + OWNED + """
                  AND (LOWER(m.name) LIKE :keyword ESCAPE '!' OR CAST(m.id AS string) = :term)
                  AND COALESCE(r.usageEndsAt, CASE
                      WHEN r.reservationTime IS NULL OR s.bookingType = 'DAY'
                          THEN TIMESTAMPADD(DAY, 1, CAST(r.reservationDate AS LocalDateTime))
                      ELSE TIMESTAMPADD(MINUTE, CASE WHEN r.serviceDurationMinutes > 0 THEN r.serviceDurationMinutes ELSE 60 END,
                          CAST(CONCAT(CAST(r.reservationDate AS string), ' ', CAST(r.reservationTime AS string)) AS LocalDateTime))
                      END) > :cutoff
                """ + ORDER_BY_STORE, Hit.class).setParameter("term", term)
                .setParameter("cutoff", ReservationPrivacyPolicy.searchCutoff());
        return OwnedStoreSearch.bind(query, ownerId, pattern, limit).getResultList();
    }

    public List<Hit> noShowMembers(Long ownerId, String pattern, String term, int limit) {
        var now = ServiceTime.now();
        var from = ReservationNoShowRestriction.earliestRelevantTime(now);
        var cutoff = now.minusDays(ReservationPrivacyPolicy.STORE_DAYS);
        Long number = term.matches("[0-9]{1,18}") ? Long.valueOf(term) : null;
        // 수동 제한만 남은 고객은 이름이나 회원 번호로도 찾을 수 없어요.
        var query = em.createQuery("SELECT s.id, s.name " + OWNED + " AND " + VISIBLE_MEMBER + """
                  AND (LOWER(m.name) LIKE :keyword ESCAPE '!' OR m.id = :number)
                  AND (EXISTS (SELECT 1 FROM ReservationNoShowRecord n
                                WHERE n.storeId = s.id AND n.memberId = m.id AND n.correctedAt IS NULL
                                  AND n.confirmedAt BETWEEN :from AND :now)
                    OR EXISTS (SELECT 1 FROM Reservation past
                                WHERE past.store = s AND past.member = m AND past.status = 'NO_SHOW'
                                  AND past.deletedAt IS NULL AND past.reservationDate BETWEEN :fromDay AND :today
                                  AND NOT EXISTS (SELECT 1 FROM ReservationNoShowRecord n WHERE n.reservationId = past.id))
                    OR EXISTS (SELECT 1 FROM StoreBookingRestriction b
                                WHERE b.storeId = s.id AND b.memberId = m.id AND b.endsAt > :now))
                """ + ORDER_BY_STORE, Hit.class).setParameter("number", number)
                .setParameter("from", from).setParameter("now", now)
                .setParameter("fromDay", from.toLocalDate()).setParameter("today", now.toLocalDate())
                .setParameter("cutoff", cutoff).setParameter("legacyCutoff", cutoff.toLocalDate());
        return OwnedStoreSearch.bind(query, ownerId, pattern, limit).getResultList();
    }
}
