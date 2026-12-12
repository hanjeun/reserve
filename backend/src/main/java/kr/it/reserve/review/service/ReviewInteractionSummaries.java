package kr.it.reserve.review.service;

import kr.it.reserve.review.dto.ReviewInteractionResponse.Summary;
import kr.it.reserve.review.repository.ReviewCommentRepository;
import kr.it.reserve.review.repository.ReviewLikeRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Component
@RequiredArgsConstructor
public class ReviewInteractionSummaries {
    private final ReviewLikeRepository likes;
    private final ReviewCommentRepository comments;

    public Map<Long, Summary> read(Collection<Long> ids, Long viewer) {
        if (ids.isEmpty()) return Map.of();
        var byReview = new HashMap<Long, ReviewLikeRepository.LikeCount>();
        for (var row : likes.countByReviewIds(ids, viewer)) byReview.put(row.getReviewId(), row);
        var commentCounts = counts(comments.countVisibleByReviewIds(ids, LocalDateTime.now()));
        return ids.stream().distinct().collect(Collectors.toMap(id -> id, id -> {
            var row = byReview.get(id);
            return new Summary(row != null && row.getViewerLike() == 1, row == null ? 0L : row.getTotal(),
                    commentCounts.getOrDefault(id, 0L));
        }));
    }

    private static Map<Long, Long> counts(List<ReviewLikeRepository.Count> rows) {
        Map<Long, Long> result = new HashMap<>();
        for (var row : rows) result.put(row.getReviewId(), row.getTotal());
        return result;
    }
}
