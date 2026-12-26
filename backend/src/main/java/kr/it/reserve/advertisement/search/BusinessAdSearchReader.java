package kr.it.reserve.advertisement.search;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import kr.it.reserve.store.search.OwnedStoreSearch;
import kr.it.reserve.store.search.OwnedStoreSearch.Hit;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
public class BusinessAdSearchReader {
    @PersistenceContext private EntityManager em;

    public List<Hit> ads(Long ownerId, String pattern, int limit) {
        var query = em.createQuery("""
                SELECT s.id, s.name FROM Advertisement a JOIN a.store s JOIN s.owner viewer
                 WHERE
                """ + OwnedStoreSearch.VISIBLE + """
                   AND a.deletedAt IS NULL AND LOWER(s.name) LIKE :keyword ESCAPE '!'
                 GROUP BY s.id, s.name ORDER BY MAX(a.id) DESC
                """, Hit.class);
        return OwnedStoreSearch.bind(query, ownerId, pattern, limit).getResultList();
    }
}
