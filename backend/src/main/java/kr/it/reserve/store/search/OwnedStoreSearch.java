package kr.it.reserve.store.search;

import jakarta.persistence.TypedQuery;
import kr.it.reserve.member.policy.MemberSearchAccess;

/** 업무별 독립 조회마다 가게 소유권과 현재 계정 자격을 함께 확인해요. */
public final class OwnedStoreSearch {
    private OwnedStoreSearch() { }

    public static final String VISIBLE = """
            s.deletedAt IS NULL AND s.personalRegistration = false
            AND viewer.id = :memberId AND viewer.role IN ('BUSINESS', 'ADMIN') AND viewer.termsAgreed = true
            AND
            """ + MemberSearchAccess.VISIBLE;

    public static TypedQuery<Hit> bind(TypedQuery<Hit> query, Long ownerId, String pattern, int limit) {
        MemberSearchAccess.requireWindow(limit);
        return MemberSearchAccess.bind(query, ownerId).setParameter("keyword", pattern).setMaxResults(limit);
    }

    public record Hit(Long id, String name, String status) {
        public Hit(Long id, String name) { this(id, name, null); }
    }
}
