package kr.it.reserve.review;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.config.updates.EntityUpdates;
import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.global.error.ReviewException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.review.dto.ReviewCreateRequest;
import kr.it.reserve.review.dto.ReviewResponse;
import kr.it.reserve.review.dto.ReviewUpdateRequest;
import kr.it.reserve.review.dto.ReviewInteractionResponse.Like;
import kr.it.reserve.review.dto.ReviewInteractionResponse.Summary;
import kr.it.reserve.review.entity.Review;
import kr.it.reserve.review.repository.ReviewRepository;
import kr.it.reserve.review.service.ReviewInteractions;
import kr.it.reserve.review.service.ReviewInteractionSummaries;
import kr.it.reserve.review.service.ReviewPhotos;
import kr.it.reserve.review.service.ReviewService;
import kr.it.reserve.review.service.ReviewMutationGuard;
import kr.it.reserve.review.service.ReviewUpdates;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

@DataJpaTest(showSql = false, properties = "spring.datasource.driver-class-name=org.h2.Driver")
@Import({kr.it.reserve.file.service.UploadTransactions.class, ReviewInteractions.class, ReviewInteractionSummaries.class, ReviewService.class, ReviewMutationGuard.class})
class ReviewInteractionQueryTest {
    @Autowired ReviewRepository reviews;
    @Autowired MemberRepository members;
    @Autowired StoreRepository stores;
    @Autowired ReviewInteractions interactions;
    @Autowired JdbcTemplate jdbc;
    @Autowired ReviewService reviewService;
    @Autowired ReservationRepository reservations;
    @MockitoBean FeedService feeds;
    @MockitoBean ReviewPhotos photos;
    @MockitoBean kr.it.reserve.file.service.FileDeletionOutboxService deletions;
    @MockitoBean ReviewUpdates updates;

    @Test
    void batchesTotalsAndViewerLikesWithoutSharingTheSelectionAcrossReviews() {
        Member author = member("author");
        Member reader = member("reader");
        Member other = member("other");
        Store store = stores.save(Store.builder().owner(reader).name("리뷰 가게").build());
        Long first = reviews.save(Review.builder().member(author).store(store).rating(5)
                .title("첫 후기").content("방문했어요.").build()).getId();
        Long second = reviews.save(Review.builder().member(author).store(store).rating(4)
                .title("다음 후기").content("방문했어요.").build()).getId();
        interactions.setLike(first, other, true);
        interactions.setLike(first, reader, true);
        interactions.setLike(second, other, true);

        assertThat(interactions.summaries(List.of(first, second, first), reader))
                .containsEntry(first, new Summary(true, 2, 0))
                .containsEntry(second, new Summary(false, 1, 0));
        assertThat(interactions.summaries(List.of(first, second), null))
                .containsEntry(first, new Summary(false, 2, 0))
                .containsEntry(second, new Summary(false, 1, 0));
    }

    @Test
    void likeAndCommentRetriesDoNotDuplicateAndAliasesStayPrivateInTheThread() {
        Member author = member("author");
        Member reader = member("reader");
        Store store = stores.save(Store.builder().owner(reader).name("리뷰 가게").build());
        Review review = reviews.save(Review.builder().member(author).store(store).rating(5)
                .title("방문 후기").content("예약을 이용했어요.").authorAlias("땅을 파는 두더지").build());
        Long id = review.getId();

        assertThat(interactions.setLike(id, reader, true)).isEqualTo(new Like(true, 1));
        assertThat(interactions.setLike(id, reader, true)).isEqualTo(new Like(true, 1));
        UUID request = UUID.randomUUID();
        var posted = interactions.addComment(id, author, request, "  답변 내용  ");
        assertThat(posted.commentCount()).isEqualTo(1);
        assertThat(interactions.addComment(id, author, request, "재시도")).isEqualTo(posted);
        assertThat(interactions.summaries(List.of(id), reader)).containsEntry(id, new Summary(true, 1, 1));
        assertThat(interactions.summaries(List.of(id), null)).containsEntry(id, new Summary(false, 1, 1));

        var comment = interactions.list(id, reader, 0).getContent().getFirst();
        assertThat(comment.id()).isEqualTo(posted.commentId());
        assertThat(comment.content()).isEqualTo("답변 내용");
        assertThat(comment.authorName()).isEqualTo("땅을 파는 두더지");
        assertThat(comment.authorPublicId()).isNull();
        assertThat(comment.authorAvatarUrl()).isNull();
        assertThat(comment.authorBadges()).isNull();
        assertThat(comment.mine()).isFalse();
        assertThatThrownBy(() -> interactions.deleteComment(id, comment.id(), reader))
                .isInstanceOfSatisfying(ReviewException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThat(interactions.deleteComment(id, comment.id(), author).commentCount()).isZero();
        assertThat(interactions.setLike(id, reader, false)).isEqualTo(new Like(false, 0));

        reviewService.moderateVisibility(id, true);
        assertThatThrownBy(() -> interactions.list(id, null, 0))
                .isInstanceOfSatisfying(ReviewException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> interactions.setLike(id, reader, true)).isInstanceOf(ReviewException.class);
    }

    @Test
    void unrelatedCommentersKeepOnlyTheirPermittedPublicProfileOnAnAnonymousReview() {
        Member writer = member("review-writer");
        Member commenter = member("comment-writer");
        Store store = stores.save(Store.builder().owner(member("store-owner")).name("리뷰 가게").build());
        Review review = reviews.save(Review.builder().member(writer).store(store).rating(4)
                .title("방문 후기").content("이용한 후기예요.").authorAlias("익명").build());
        var profile = new FeedDto.Profile(UUID.randomUUID().toString(), "공개 닉네임", null,
                "https://example.invalid/commenter.png", true, FeedDto.AvatarSource.ACCOUNT);
        when(feeds.reviewAuthors(List.of(commenter.getId()), null)).thenReturn(Map.of(commenter.getId(), profile));
        var own = interactions.addComment(review.getId(), writer, UUID.randomUUID(), "작성자 댓글");
        var other = interactions.addComment(review.getId(), commenter, UUID.randomUUID(), "회원 댓글");

        var thread = interactions.list(review.getId(), null, 0).getContent();
        assertThat(thread).filteredOn(row -> row.id().equals(own.commentId())).singleElement().satisfies(row -> {
            assertThat(row.authorName()).isEqualTo("익명");
            assertThat(row.authorPublicId()).isNull();
            assertThat(row.authorAvatarUrl()).isNull();
            assertThat(row.authorBadges()).isNull();
        });
        assertThat(thread).filteredOn(row -> row.id().equals(other.commentId())).singleElement().satisfies(row -> {
            assertThat(row.authorName()).isEqualTo(profile.nickname());
            assertThat(row.authorPublicId()).isEqualTo(profile.publicId());
            assertThat(row.authorAvatarUrl()).isEqualTo(profile.avatarUrl());
            assertThat(row.mine()).isFalse();
        });
    }

    private Member member(String id) {
        return members.save(Member.builder().name(id).email(id + "@review.example.invalid").termsAgreed(true).build());
    }

    @Test
    void onlyTheWriterCanChangeAttributionAndUnspecifiedUpdatesPreserveTheExistingAlias() throws Exception {
        Member writer = member("attribution-writer");
        Member other = member("attribution-viewer");
        Store store = stores.save(Store.builder().owner(other).name("리뷰 가게").build());
        var review = reviews.saveAndFlush(Review.builder().member(writer).store(store).rating(5)
                .title("방문 후기").content("합성 후기").authorAlias("기존 별칭").build());
        var profile = new FeedDto.Profile(UUID.randomUUID().toString(), "공개 프로필", null,
                "https://example.invalid/test.png", true, FeedDto.AvatarSource.ACCOUNT);
        when(feeds.reviewAuthors(List.of(writer.getId()), null)).thenReturn(Map.of(writer.getId(), profile));

        String fields = "{\"rating\":4,\"title\":\"수정 후기\",\"content\":\"내용을 수정했어요.\"";
        var mapper = new ObjectMapper();
        for (String optional : List.of("", ",\"authorAlias\":null")) {
            var request = mapper.readValue(fields + optional + "}", ReviewUpdateRequest.class);
            assertThat(reviewService.updateReview(review.getId(), request, writer).getAuthorAlias()).isEqualTo("기존 별칭");
        }
        var account = mapper.readValue(fields + ",\"authorAlias\":\"\"}", ReviewUpdateRequest.class);
        reviewService.updateReview(review.getId(), account, writer);
        var named = reviewService.getReview(review.getId(), null);
        assertThat(named.getMemberName()).isEqualTo(profile.nickname());
        assertThat(named.getAuthorPublicId()).isEqualTo(profile.publicId());
        assertThat(named.getAuthorAvatarUrl()).isEqualTo(profile.avatarUrl());
        assertThat(named.getMemberId()).isNull();
        assertThat(reviews.findPublishedProfileReviews(writer.getId(), false, LocalDateTime.now(), PageRequest.of(0, 10))).hasSize(1);

        var anonymous = mapper.readValue(fields + ",\"authorAlias\":\"익명\"}", ReviewUpdateRequest.class);
        reviewService.updateReview(review.getId(), anonymous, writer, List.of(), List.of());
        var hidden = reviewService.getReview(review.getId(), null);
        assertThat(hidden.getMemberName()).isEqualTo("익명");
        assertThat(hidden.getAuthorPublicId()).isNull();
        assertThat(hidden.getAuthorAvatarUrl()).isNull();
        assertThat(hidden.getMemberId()).isNull();
        assertThat(reviews.findPublishedProfileReviews(writer.getId(), false, LocalDateTime.now(), PageRequest.of(0, 10))).isEmpty();
        var operations = ArgumentCaptor.forClass(EntityUpdates.Operation.class);
        verify(updates, times(4)).changed(argThat(row -> review.getId().equals(row.getId())), operations.capture());
        assertThat(operations.getAllValues()).containsExactly(EntityUpdates.Operation.UPDATED, EntityUpdates.Operation.UPDATED,
                EntityUpdates.Operation.INVALIDATED, EntityUpdates.Operation.INVALIDATED);
        assertThatThrownBy(() -> reviewService.updateReview(review.getId(), account, other))
                .isInstanceOfSatisfying(ReviewException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThat(reviews.findById(review.getId()).orElseThrow().getAuthorAlias()).isEqualTo("익명");
    }

    @Test
    void myReviewPagesKeepPrivateAuthorshipAndHaveAStableBoundedOrder() {
        Member writer = member("page-writer");
        Member other = member("page-other");
        Store store = stores.saveAndFlush(Store.builder().owner(other).name("후기 가게").build());
        var first = reviews.save(Review.builder().member(writer).store(store).rating(4).title("첫 후기").content("후기").build());
        var second = reviews.save(Review.builder().member(writer).store(store).rating(5).title("둘째 후기").content("후기").authorAlias("익명").build());
        reviews.save(Review.builder().member(other).store(store).rating(3).title("타인 후기").content("후기").build());
        reviews.save(Review.builder().member(writer).store(store).rating(3).title("삭제 후기").content("후기").deletedAt(LocalDateTime.now()).build());
        interactions.setLike(second.getId(), writer, true);
        interactions.addComment(second.getId(), other, UUID.randomUUID(), "방문 댓글");
        LocalDateTime sameTime = LocalDateTime.of(2026, 1, 1, 12, 0);
        reviews.flush();
        jdbc.update("UPDATE review SET created_at = ? WHERE review_id IN (?, ?)", sameTime, first.getId(), second.getId());
        var page = reviewService.getMyReviews(writer, 0, 1);
        assertThat(page.getTotalElements()).isEqualTo(2);
        assertThat(page.getContent()).singleElement().satisfies(row -> {
            assertThat(row.getId()).isEqualTo(second.getId());
            assertThat(row.getStorePublicId()).isEqualTo(store.getPublicId());
            assertThat(row.isMine()).isTrue();
            assertThat(row.getAuthorPublicId()).isNull();
            assertThat(row.getInteractions()).isEqualTo(new Summary(true, 1, 1));
        });
        assertThat(reviewService.getMyReviews(writer, 1, 1).getContent()).extracting(ReviewResponse::getId).containsExactly(first.getId());
        assertThat(reviewService.getMyReviews(writer, -1, 1000).getSize()).isEqualTo(100);

        reviewService.moderateVisibility(second.getId(), true);
        assertThat(reviewService.getMyReviews(writer, 0, 1).getContent()).singleElement().satisfies(row -> {
            assertThat(row.getId()).isEqualTo(second.getId());
            assertThat(row.getInteractions()).isNull();
        });
        assertThat(reviewService.getMyReviews(writer)).filteredOn(row -> row.getId().equals(second.getId()))
                .singleElement().satisfies(row -> assertThat(row.getInteractions()).isNull());
    }

    @Test
    void oneCompletedVisitStaysConsumedAfterItsReviewIsRemoved() {
        Member customer = member("visited");
        Store store = stores.save(Store.builder().owner(member("host")).name("예약 리뷰 가게").build());
        Reservation older = completed(customer, store, 1);
        Reservation latest = completed(customer, store, 2);
        var request = new ReviewCreateRequest();
        request.setReservationId(latest.getId());
        request.setRating(5);
        request.setTitle("방문 후기");
        request.setContent("예약을 이용하고 리뷰를 남겼어요.");
        assertThat(reviewable(customer, store)).extracting(Reservation::getId).containsExactly(latest.getId(), older.getId());
        assertThat(reviewService.canWriteReview(latest.getId(), customer)).isTrue();

        Long reviewId = reviewService.createReview(request, customer).getId();
        assertThat(reviewService.canWriteReview(latest.getId(), customer)).isFalse();
        assertThat(reviewable(customer, store)).extracting(Reservation::getId).containsExactly(older.getId());

        reviewService.deleteReview(reviewId, customer);
        reviews.flush();
        assertThat(reviews.existsByReservationId(latest.getId())).isFalse();
        assertThat(reservations.findById(latest.getId())).get().matches(Reservation::isReviewWritten);
        assertThat(reviewable(customer, store)).extracting(Reservation::getId).containsExactly(older.getId());
        assertThat(reviewService.canWriteReview(latest.getId(), customer)).isFalse();
        assertThatThrownBy(() -> reviewService.createReview(request, customer))
                .isInstanceOfSatisfying(ReviewException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void aHiddenLegacyReviewConsumesTheVisitWithoutReturningADeadReviewLink() {
        Member customer = member("legacy");
        Store store = stores.save(Store.builder().owner(member("legacy-host")).name("기존 리뷰 가게").build());
        Reservation visit = completed(customer, store, 1);
        reviews.saveAndFlush(Review.builder().member(customer).store(store).reservation(visit).rating(3)
                .title("숨겨진 리뷰").content("이전에 등록한 리뷰예요.").moderationHidden(true).build());
        assertThat(reservations.findReviewIdsByReservationIds(List.of(visit.getId()))).singleElement()
                .satisfies(row -> { assertThat(row[0]).isEqualTo(visit.getId()); assertThat(row[1]).isNull(); });
        assertThat(reviewable(customer, store)).isEmpty();
        assertThat(reviewService.canWriteReview(visit.getId(), customer)).isFalse();
    }

    private Reservation completed(Member customer, Store store, int day) {
        return reservations.save(Reservation.builder().member(customer).store(store).guestCount(1)
                .reservationDate(LocalDate.of(2026, 1, day)).reservationTime(LocalTime.NOON)
                .status(Reservation.ReservationStatus.COMPLETED).build());
    }

    private List<Reservation> reviewable(Member member, Store store) {
        return reservations.findReviewableVisits(member.getId(), store.getId(), Reservation.ReservationStatus.COMPLETED, PageRequest.of(0, 5));
    }
}
