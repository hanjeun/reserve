package kr.it.reserve.feed.repository;

import jakarta.persistence.LockModeType;
import kr.it.reserve.feed.entity.FeedProfile;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface FeedProfileRepository extends JpaRepository<FeedProfile, Long> {
    Optional<FeedProfile> findByMember_Id(Long memberId);
    Optional<FeedProfile> findByPublicId(String publicId);
    @Query("SELECT p.member.id FROM FeedProfile p WHERE p.publicId = :publicId")
    Optional<Long> findMemberIdByPublicId(String publicId);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM FeedProfile p WHERE p.member.id = :memberId")
    Optional<FeedProfile> findByMemberIdForUpdate(Long memberId);
    @EntityGraph(attributePaths = "member")
    List<FeedProfile> findByMember_IdIn(Collection<Long> ids);
    boolean existsByNicknameKeyAndMember_IdNot(String nicknameKey, Long memberId);
}
