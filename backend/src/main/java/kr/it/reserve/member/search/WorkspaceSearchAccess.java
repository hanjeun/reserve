package kr.it.reserve.member.search;

import jakarta.persistence.EntityManager;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.policy.MemberSearchAccess;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Repository
@RequiredArgsConstructor
public class WorkspaceSearchAccess {
    private final EntityManager entityManager;

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW, timeout = 3)
    public boolean allowed(Long viewerId, Role role) {
        if (role != Role.ADMIN && role != Role.BUSINESS) return false;
        var query = entityManager.createQuery("""
                SELECT viewer.id FROM Member viewer WHERE viewer.id = :memberId AND viewer.role = :role
                  AND viewer.termsAgreed = true AND
                """ + MemberSearchAccess.VISIBLE, Long.class);
        return !MemberSearchAccess.bind(query, viewerId).setParameter("role", role).getResultList().isEmpty();
    }
}
