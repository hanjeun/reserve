package kr.it.reserve.review.service;

import kr.it.reserve.config.updates.EntityUpdates;

import kr.it.reserve.global.common.PageRequests;
import kr.it.reserve.global.error.ReviewException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.review.dto.ReviewCreateRequest;
import kr.it.reserve.review.dto.ReviewInteractionResponse.Summary;
import kr.it.reserve.review.dto.ReviewResponse;
import kr.it.reserve.review.dto.ReviewUpdateRequest;
import kr.it.reserve.review.entity.Review;
import kr.it.reserve.review.entity.ReviewPhoto;
import kr.it.reserve.review.repository.ReviewRepository;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.file.service.UploadTransactions;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Predicate;

@Slf4j
@RequiredArgsConstructor
@Service
public class ReviewService {

    private final ReviewRepository reviewRepository;
    private final ReservationRepository reservationRepository;
    private final ReviewMutationGuard mutations;
    private final ReviewPhotos photos;
    private final ReviewAuthorReader feeds;
    private final ReviewInteractions interactions;
    private final UploadTransactions uploads;
    @Autowired(required = false)
    private ReviewUpdates updates;

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ReviewResponse createReview(ReviewCreateRequest request, Member member) {
        return saveReview(request, member, List.of(), null);
    }

    public ReviewResponse createReview(ReviewCreateRequest request, Member member, List<MultipartFile> files) {
        if (files.isEmpty()) return uploads.writeCommitted(() -> saveReview(request, member, List.of(), null));
        int version = uploads.writeCommitted(() -> {
            Member author = lockWriter(member);
            eligibleReservation(request, author);
            photos.validate(List.of(), List.of(), files, null);
            return author.getAuthVersion();
        });
        var staged = photos.stage(member.getId(), files);
        return uploads.writeCommitted(() -> saveReview(request, member, staged, version));
    }

    private Member lockWriter(Member member) {
        Member author = mutations.lockAuthor(member.getId());
        if (author.isDeleted() || author.isSuspended()) {
            throw new ReviewException("현재 리뷰를 작성할 수 없어요.", HttpStatus.FORBIDDEN);
        }
        if (!author.isTermsAgreed()) {
            throw new ReviewException("서비스 이용 약관에 동의해야 리뷰를 작성할 수 있어요.", HttpStatus.FORBIDDEN);
        }

        return author;
    }

    private Reservation eligibleReservation(ReviewCreateRequest request, Member author) {
        Reservation reservation = mutations.lockReservation(request.getReservationId())
                .orElseThrow(() -> new ReviewException("예약을 찾을 수 없어요.", HttpStatus.NOT_FOUND));

        validateReviewEligibility(reservation, author);
        return reservation;
    }

    private void checkUploadOwner(Member author, int version) {
        if (author.getAuthVersion() != version || author.isAccountProtected()) {
            throw new ReviewException("다시 로그인해주세요.", HttpStatus.UNAUTHORIZED);
        }
    }

    private ReviewResponse saveReview(ReviewCreateRequest request, Member member,
                                      List<ReviewPhotos.Staged> staged, Integer version) {
        Member author = lockWriter(member);
        if (version != null) checkUploadOwner(author, version);
        Reservation reservation = eligibleReservation(request, author);
        Store store = mutations.lockStore(reservation.getStore().getId());
        mutations.consumeVisit(reservation);

        Review review = Review.builder()
                .member(author)
                .store(store)
                .reservation(reservation)
                .rating(request.getRating())
                .title(request.getTitle())
                .content(request.getContent())
                .authorAlias(normalizeAlias(request.getAuthorAlias()))
                .build();

        photos.apply(review, List.of(), staged, null);
        Review savedReview = reviewRepository.saveAndFlush(review);
        log.info("Review created: reviewId={}", savedReview.getId());

        mutations.updateRating(store);
        if (updates != null) updates.changed(savedReview, EntityUpdates.Operation.CREATED);

        return response(savedReview, author, Summary.EMPTY);
    }

    @Transactional
    public void deleteReview(Long reviewId, Member member) {
        deleteReview(reviewId, member, null);
    }

    @Transactional
    public void deleteReview(Long reviewId, Member member, String expectedVersion) {
        Review review = findReviewForUpdate(reviewId);
        validateReviewOwnership(review, member);
        requireVersion(review, expectedVersion);

        Store store = review.getStore();
        if (review.getReservation() != null) review.getReservation().setReviewWritten(true);
        photos.enqueueDeletion(review.getPhotos(), reviewId);
        reviewRepository.delete(review);
        log.info("Review deleted: reviewId={}", reviewId);

        mutations.updateRating(store);
        if (updates != null) updates.changed(review, EntityUpdates.Operation.DELETED);
    }

    @Transactional
    public ReviewResponse updateReview(Long reviewId, ReviewUpdateRequest request, Member member) {
        return saveChanges(reviewId, request, member, List.of(), List.of(), null);
    }

    private record Edit(int authVersion, String reviewVersion) {}

    public ReviewResponse updateReview(Long reviewId, ReviewUpdateRequest request, Member member,
                                       List<Long> removedIds, List<MultipartFile> files) {
        if (files.isEmpty()) return uploads.write(() -> saveChanges(reviewId, request, member, removedIds, List.of(), null));
        Edit edit = uploads.write(() -> {
            Member author = lockWriter(member);
            Review review = findReviewForUpdate(reviewId);
            validateReviewOwnership(review, author);
            requireVersion(review, request.getExpectedVersion());
            photos.validate(review.getPhotos(), removedIds, files, request.getPhotoOrder());
            return new Edit(author.getAuthVersion(), ReviewResponse.versionOf(review));
        });
        var staged = photos.stage(member.getId(), files);
        return uploads.write(() -> saveChanges(reviewId, request, member, removedIds, staged, edit));
    }

    private ReviewResponse saveChanges(Long reviewId, ReviewUpdateRequest request, Member member,
                                       List<Long> removedIds, List<ReviewPhotos.Staged> staged, Edit edit) {
        if (edit != null) checkUploadOwner(lockWriter(member), edit.authVersion());
        Review review = findReviewForUpdate(reviewId);
        validateReviewOwnership(review, member);
        requireVersion(review, edit == null ? request.getExpectedVersion() : edit.reviewVersion());

        photos.apply(review, removedIds, staged, request.getPhotoOrder());
        review.update(request.getRating(), request.getTitle(), request.getContent());
        String previousAlias = review.getAuthorAlias();
        if (request.getAuthorAlias() != null) review.setAuthorAlias(normalizeAlias(request.getAuthorAlias()));
        reviewRepository.flush();
        log.info("Review updated: reviewId={}", reviewId);

        mutations.updateRating(review.getStore());
        if (updates != null) updates.changed(review, Objects.equals(previousAlias, review.getAuthorAlias())
                ? EntityUpdates.Operation.UPDATED : EntityUpdates.Operation.INVALIDATED);

        return responses(List.of(review), member).getFirst();
    }

    /**
     * 단일 리뷰 조회
     */
    @Transactional(readOnly = true)
    public ReviewResponse getReview(Long reviewId, Member viewer) {
        return responses(List.of(requirePublished(findReviewByIdOrThrow(reviewId))), viewer).getFirst();
    }

    @Transactional(readOnly = true)
    public PhotoRead getPhoto(Long reviewId, Long photoId, ReviewPhotos.Size size, Predicate<String> notModified) {
        var photo = reviewRepository.findPublishedPhoto(reviewId, photoId)
                .filter(row -> !row.getReview().getStore().isDeleted() && !row.getReview().getStore().isSuspended())
                .orElseThrow(() -> new ReviewException("리뷰 사진을 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        photos.requireKey();
        String imageId = UUID.nameUUIDFromBytes(photo.getObjectKey().getBytes(StandardCharsets.UTF_8)).toString();
        String etag = "\"" + imageId + "-" + size.cacheVersion() + "\"";
        return new PhotoRead(etag, notModified.test(etag) ? null : photos.read(photo, size));
    }

    public record PhotoRead(String etag, ReviewPhotos.ImageContent image) { }

    @Transactional
    public ReviewResponse replyAsOwner(Long id, Member owner, String reply) {
        Review review = requirePublished(findReviewForUpdate(id));
        Store store = review.getStore();
        if (store.isDeleted() || store.getOwner() == null || !owner.getId().equals(store.getOwner().getId())) {
            throw new ReviewException("본인 가게의 리뷰에만 답변할 수 있어요.", HttpStatus.FORBIDDEN);
        }
        if (store.isPersonalRegistration()) {
            throw new ReviewException("개인 공간에는 사업자 답변을 남길 수 없어요.", HttpStatus.FORBIDDEN);
        }
        review.setOwnerReply(reply.strip());
        review.setOwnerRepliedAt(kr.it.reserve.global.common.ServiceTime.now());
        if (updates != null) updates.changed(review, EntityUpdates.Operation.UPDATED);
        return responses(List.of(review), owner).getFirst();
    }

    @Transactional
    public void moderateVisibility(Long id, boolean hidden) {
        Review review = findReviewForUpdate(id);
        if (review.isModerationHidden() == hidden) return;
        review.setModerationHidden(hidden);
        mutations.updateRating(review.getStore());
        if (updates != null) updates.changed(review, EntityUpdates.Operation.UPDATED);
    }

    private Review requirePublished(Review review) {
        if (!review.isPublished()) throw new ReviewException("리뷰를 찾을 수 없어요.", HttpStatus.NOT_FOUND);
        return review;
    }

    @Transactional(readOnly = true)
    public List<ReviewResponse> getStoreReviews(Long storeId, Member viewer) {
        var reviews = reviewRepository.findByStoreIdOrderByCreatedAtDesc(storeId).stream().filter(Review::isPublished).toList();
        return responses(reviews, viewer);
    }

    public record ReviewCursor(Long beforeId, LocalDateTime beforeDate) { }
    public record StoreReviewPage(List<ReviewResponse> content, ReviewCursor next) { }

    @Transactional(readOnly = true)
    public StoreReviewPage getStoreReviewPage(Long storeId, int limit, int pageIndex, Long beforeId, LocalDateTime beforeDate,
                                               Long focusId, Member viewer) {
        var request = PageRequests.bounded(beforeId == null ? pageIndex : 0, Math.min(limit, 10));
        var page = reviewRepository.findPublishedStoreReviews(storeId, LocalDateTime.now(), beforeDate, beforeId,
                request);
        var selected = new ArrayList<>(page.getContent());
        ReviewCursor next = null;
        if (page.hasNext()) {
            Review last = selected.getLast();
            next = new ReviewCursor(last.getId(), last.getCreatedAt());
        }
        if (request.getPageNumber() == 0 && beforeId == null && focusId != null
                && selected.stream().noneMatch(review -> focusId.equals(review.getId()))) {
            reviewRepository.findById(focusId)
                    .filter(review -> storeId.equals(review.getStore().getId()) && review.isPublished())
                    .ifPresent(selected::addFirst);
        }
        return new StoreReviewPage(responses(selected, viewer), next);
    }

    @Transactional(readOnly = true)
    public List<ReviewResponse> getMyReviews(Member member) {
        return responses(reviewRepository.findByMemberOrderByCreatedAtDesc(member), member);
    }

    @Transactional(readOnly = true)
    public Page<ReviewResponse> getMyReviews(Member member, int page, int size) {
        var request = PageRequests.bounded(page, size);
        var result = reviewRepository.findByMember_IdAndDeletedAtIsNullOrderByCreatedAtDescIdDesc(member.getId(), request);
        return new PageImpl<>(responses(result.getContent(), member), request, result.getTotalElements());
    }

    @Transactional(readOnly = true)
    public Double getAverageRating(Long storeId) {
        Double avg = reviewRepository.findAverageRatingByStoreId(storeId);
        return avg != null ? Math.round(avg * 10) / 10.0 : 0.0;
    }

    @Transactional(readOnly = true)
    public long getReviewCount(Long storeId) {
        return reviewRepository.countByStoreId(storeId);
    }

    @Transactional(readOnly = true)
    public ReviewResponse getReviewByReservationId(Long reservationId, Member member) {
        return reviewRepository.findByReservationId(reservationId)
                .filter(review -> review.getMember().getId().equals(member.getId()) && review.isPublished())
                .map(review -> responses(List.of(review), member).getFirst())
                .orElse(null);
    }

    private List<ReviewResponse> responses(List<Review> reviews, Member viewer) {
        if (reviews.isEmpty()) return List.of();
        var authors = feeds.reviewAuthors(reviews.stream().filter(review -> review.getAuthorAlias() == null)
                .map(review -> review.getMember().getId()).distinct().toList(), viewer);
        var summaries = interactions.summaries(reviews.stream().filter(Review::isPublished).map(Review::getId).toList(), viewer);
        return reviews.stream().map(review -> {
            Long authorId = review.getMember().getId();
            boolean mine = viewer != null && authorId.equals(viewer.getId());
            return ReviewResponse.fromEntity(review, authors.get(authorId), mine, summaries.get(review.getId()));
        }).toList();
    }

    private ReviewResponse response(Review review, Member author, Summary summary) {
        var profile = review.getAuthorAlias() == null ? feeds.reviewAuthors(List.of(author.getId()), author).get(author.getId()) : null;
        return ReviewResponse.fromEntity(review, profile, true, summary);
    }

    private static String normalizeAlias(String alias) {
        return alias == null || alias.isBlank() ? null : alias.strip();
    }

    @Transactional(readOnly = true)
    public boolean canWriteReview(Long reservationId, Member member) {
        if (!member.isTermsAgreed()) return false;
        return reservationRepository.findById(reservationId)
                .map(res -> res.getMember().getId().equals(member.getId()) &&
                        isCompletedVisit(res) && !hasWrittenReview(res))
                .orElse(false);
    }

    private Review findReviewByIdOrThrow(Long id) {
        return reviewRepository.findById(id)
                .filter(review -> !review.isDeleted())
                .orElseThrow(() -> new ReviewException("리뷰를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private Review findReviewForUpdate(Long id) {
        return mutations.lockReview(id, false)
                .orElseThrow(() -> new ReviewException("리뷰를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private void requireVersion(Review review, String expected) {
        if (expected == null) return;
        if (!expected.equals(ReviewResponse.versionOf(review))
                || !reviewRepository.findPhotoIdsForUpdate(review.getId()).equals(review.getPhotos().stream().map(ReviewPhoto::getId).toList())) {
            throw new ReviewException("리뷰나 사진이 변경됐어요. 다시 불러와 확인해 주세요.", HttpStatus.CONFLICT);
        }
    }

    private void validateReviewOwnership(Review review, Member member) {
        if (!review.getMember().getId().equals(member.getId())) {
            throw new ReviewException("본인의 리뷰만 관리할 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    private void validateReviewEligibility(Reservation reservation, Member member) {
        // 1. 본인 확인
        if (!reservation.getMember().getId().equals(member.getId())) {
            throw new ReviewException("본인의 예약에만 리뷰를 작성할 수 있어요.", HttpStatus.FORBIDDEN);
        }
        // 2. 상태 확인
        if (!isCompletedVisit(reservation)) {
            throw new ReviewException("이용완료된 예약에만 리뷰를 작성할 수 있어요.", HttpStatus.BAD_REQUEST);
        }
        // 3. 중복 확인
        if (hasWrittenReview(reservation)) {
            throw new ReviewException("이미 리뷰를 작성한 예약이에요.", HttpStatus.CONFLICT);
        }
    }

    private static boolean isCompletedVisit(Reservation reservation) {
        return !reservation.isDeleted() && reservation.getStatus() == Reservation.ReservationStatus.COMPLETED;
    }

    private boolean hasWrittenReview(Reservation reservation) {
        return reservation.isReviewWritten() || reviewRepository.existsByReservationId(reservation.getId());
    }
}
