package kr.it.reserve.review.repository;

import kr.it.reserve.review.entity.ReviewLike;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ReviewLikeRepository extends JpaRepository<ReviewLike, Long> {
    Optional<ReviewLike> findByReview_IdAndMember_Id(Long reviewId, Long memberId);
    long countByReview_Id(Long reviewId);

    @Query("""
            SELECT l.review.id AS reviewId, COUNT(l) AS total,
                   MAX(CASE WHEN l.member.id = :memberId THEN 1 ELSE 0 END) AS viewerLike
            FROM ReviewLike l WHERE l.review.id IN :ids GROUP BY l.review.id
            """)
    List<LikeCount> countByReviewIds(Collection<Long> ids, Long memberId);

    interface LikeCount extends Count {
        int getViewerLike();
    }

    interface Count {
        Long getReviewId();
        long getTotal();
    }
}
