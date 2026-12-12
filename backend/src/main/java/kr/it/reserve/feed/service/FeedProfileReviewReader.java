package kr.it.reserve.feed.service;

import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.review.dto.PublicReviewAuthor;
import kr.it.reserve.review.dto.ReviewInteractionResponse.Summary;
import kr.it.reserve.review.dto.ReviewResponse;
import kr.it.reserve.review.entity.Review;
import kr.it.reserve.review.repository.ReviewRepository;
import kr.it.reserve.review.service.ReviewInteractionSummaries;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneOffset;

@Component
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class FeedProfileReviewReader implements ProfileReviewReader {
    private final ReviewRepository reviews;
    private final ReviewInteractionSummaries interactions;

    @Override
    public Page<FeedDto.ProfileReview> findPublished(Long memberId, boolean mine, LocalDateTime now, Pageable page,
                                                      PublicReviewAuthor author, Long viewer) {
        var found = reviews.findPublishedProfileReviews(memberId, mine, now, page);
        var summaries = interactions.read(found.stream().map(Review::getId).toList(), viewer);
        return found.map(review -> {
            var card = ReviewResponse.fromEntity(review, author, mine, summaries.getOrDefault(review.getId(), Summary.EMPTY));
            return new FeedDto.ProfileReview(card.getId(), card.getStorePublicId(), card.getStoreName(), card.getRating(),
                    card.getTitle(), card.getContent(), card.getPhotos().stream().map(photo -> new FeedDto.ProfileReviewPhoto(
                    photo.id(), photo.url(), photo.width(), photo.height(), photo.thumbnailUrl(), photo.displayUrl())).toList(),
                    card.getCreatedAt().atOffset(ZoneOffset.UTC), card);
        });
    }
}
