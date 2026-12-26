package kr.it.reserve.waiting.search;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.store.search.OwnedStoreSearch;
import kr.it.reserve.store.search.OwnedStoreSearch.Hit;
import kr.it.reserve.waiting.entity.WaitingStatus;
import org.springframework.stereotype.Repository;
import java.time.ZoneOffset;
import java.util.List;

@Repository
public class BusinessWaitingSearchReader {
    @PersistenceContext private EntityManager em;

    public List<Hit> waiting(Long ownerId, String pattern, int limit) {
        // 대기 명단에는 아직 진행 중인 접수와 한국 시간으로 오늘 끝난 접수만 남아요.
        var start = ServiceTime.today().atStartOfDay(ServiceTime.ZONE);
        var query = em.createQuery("""
                SELECT s.id, s.name FROM WaitingEntry w JOIN Store s ON s.id = w.storeId JOIN s.owner viewer
                 WHERE
                """ + OwnedStoreSearch.VISIBLE + """
                   AND (w.status IN :active OR (w.status IN :terminal AND w.finishedAt >= :start AND w.finishedAt < :end))
                   AND LOWER(CONCAT(CAST(w.entryNumber AS string), '번 ', COALESCE(w.displayName, '이름 미입력')))
                       LIKE :keyword ESCAPE '!'
                 GROUP BY s.id, s.name ORDER BY MAX(w.id) DESC
                """, Hit.class).setParameter("active", WaitingStatus.ACTIVE).setParameter("terminal", WaitingStatus.TERMINAL)
                .setParameter("start", start.withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime())
                .setParameter("end", start.plusDays(1).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime());
        return OwnedStoreSearch.bind(query, ownerId, pattern, limit).getResultList();
    }
}
