package kr.it.reserve.feed.repository;

import kr.it.reserve.feed.entity.FeedProfile;
import kr.it.reserve.feed.entity.ProfileFavorite;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import java.time.LocalDateTime;

public interface ProfileFavoriteRepository extends JpaRepository<ProfileFavorite, Long> {
    boolean existsByMember_IdAndProfile_Id(Long viewer, Long profileId);
    long deleteByMember_IdAndProfile_PublicId(Long viewer, String publicId);

    @Query("""
            select p from ProfileFavorite f join f.profile p join p.member m
            where f.member.id = :viewer and p.hidden = false and p.nickname <> ''
            and (coalesce(p.pageVisibility, p.visibility) is null or coalesce(p.pageVisibility, p.visibility) <> :privateVisibility)
            and m.deletedAt is null and m.termsAgreed = true and
                (m.status = kr.it.reserve.member.entity.MemberStatus.ACTIVE or
                 (m.status = kr.it.reserve.member.entity.MemberStatus.SUSPENDED and m.suspendedUntil < :now))
            order by f.id desc
            """)
    Page<FeedProfile> visibleToOwner(Long viewer, FeedProfile.Visibility privateVisibility, LocalDateTime now, Pageable pageable);
}
