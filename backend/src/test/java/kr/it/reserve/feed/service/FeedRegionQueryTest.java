package kr.it.reserve.feed.service;

import jakarta.persistence.EntityManager;
import kr.it.reserve.feed.FeedPolicy;
import kr.it.reserve.feed.FeedInteractionPolicy;
import kr.it.reserve.feed.FeedException;
import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.feed.dto.FeedInteractionDto;
import kr.it.reserve.feed.entity.FeedComment;
import kr.it.reserve.feed.entity.FeedPost;
import kr.it.reserve.feed.entity.FeedProfile;
import kr.it.reserve.feed.entity.ContentLike;
import kr.it.reserve.feed.news.StoreNewsAvailability;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.feed.repository.FeedAuditRepository;
import kr.it.reserve.feed.repository.FeedMediaRepository;
import kr.it.reserve.feed.repository.FeedCommentRepository;
import kr.it.reserve.feed.repository.ContentLikeRepository;
import kr.it.reserve.feed.repository.FeedPostRepository;
import kr.it.reserve.feed.repository.FeedProfileRepository;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MemberStatus;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.promotion.entity.Promotion;
import kr.it.reserve.promotion.repository.PromotionRepository;
import kr.it.reserve.review.entity.Review;
import kr.it.reserve.review.entity.ReviewPhoto;
import kr.it.reserve.review.repository.ReviewRepository;
import kr.it.reserve.review.repository.ReviewCommentRepository;
import kr.it.reserve.review.repository.ReviewLikeRepository;
import kr.it.reserve.review.service.ReviewInteractionSummaries;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@DataJpaTest(showSql = false, properties = "spring.datasource.driver-class-name=org.h2.Driver")
class FeedRegionQueryTest {
    private static final LocalDateTime NOW = LocalDateTime.parse("2026-10-12T04:00:00");
    @Autowired FeedProfileRepository profiles;
    @Autowired FeedPostRepository posts;
    @Autowired FeedCommentRepository comments;
    @Autowired ContentLikeRepository likes;
    @Autowired ReviewRepository reviews;
    @Autowired ReviewLikeRepository reviewLikes;
    @Autowired ReviewCommentRepository reviewComments;
    @Autowired FeedMediaRepository media;
    @Autowired MemberRepository members;
    @Autowired StoreRepository stores;
    @Autowired PromotionRepository promotions;
    @Autowired EntityManager entityManager;
    private FeedService feeds;
    private final FileStorageService storage = mock(FileStorageService.class);
    private final FileDeletionOutboxService cleanup = mock(FileDeletionOutboxService.class);
    private final FeedInteractionPolicy interactions = mock(FeedInteractionPolicy.class);

    @BeforeEach void configure() {
        var summaries = new ReviewInteractionSummaries(reviewLikes, reviewComments);
        feeds = new FeedService(new FeedPolicy(true), profiles, posts, comments, new FeedProfileReviewReader(reviews, summaries), media, members, stores, promotions,
                storage, cleanup, interactions, likes, new kr.it.reserve.file.service.UploadTransactions(cleanup));
        ReflectionTestUtils.setField(feeds, "entityManager", entityManager);
    }

    @Test void firstProfileCannotReplaceAProfileCreatedInAnotherWindowAndOnlyTheOwnerGetsTheNextVersion() {
        var owner = member("first-profile");
        var create = new FeedDto.ProfileRequest("첫 닉네임", "첫 소개", null, null,
                FeedProfile.Visibility.PUBLIC, false, null, null, "new");
        var saved = feeds.updateProfile(owner.getId(), create);
        assertThat(saved.editVersion()).matches("[0-9a-f]{64}");
        assertThat(feeds.publicProfile(saved.publicId()).editVersion()).isNull();
        assertThat(feeds.myProfile(owner.getId()).editVersion()).isEqualTo(saved.editVersion());
        assertThatThrownBy(() -> feeds.updateProfile(owner.getId(), create))
                .isInstanceOfSatisfying(FeedException.class, conflict -> assertThat(conflict.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        var edit = new FeedDto.ProfileRequest("두 번째 이름", "기존 소개", null, null,
                FeedProfile.Visibility.MEMBERS, false, null, null, saved.editVersion());
        var result = feeds.updateProfile(owner.getId(), edit);
        assertThat(result.nickname()).isEqualTo("두 번째 이름");
        assertThat(result.editVersion()).isNotEqualTo(saved.editVersion());
    }

    @Test void changingOnlyPrivacyStopsTheOriginalUploadAndPhotoCleanup() {
        var owner = member("profile-change");
        var previous = profile(owner);
        previous.setVisibility(FeedProfile.Visibility.PUBLIC);
        var version = feeds.myProfile(owner.getId()).editVersion();
        previous.setAcceptsDirectMessages(true);
        entityManager.flush();
        var request = new FeedDto.ProfileRequest("변경 이름", "", null, null, FeedProfile.Visibility.PUBLIC,
                false, null, null, version);
        var upload = new MockMultipartFile("image", "test.png", "image/png", new byte[]{1, 2});
        assertThatThrownBy(() -> feeds.updateProfile(owner.getId(), request, upload))
                .isInstanceOfSatisfying(FeedException.class, conflict -> assertThat(conflict.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        verifyNoInteractions(storage, cleanup);
        assertThat(previous.isAcceptsDirectMessages()).isTrue();
        assertThat(previous.getNickname()).isEqualTo(owner.getName());
    }

    @Test void deletingNewsRequiresTheConfirmedRevisionBeforeTouchingTheLinkedPost() {
        var owner = member("news-delete");
        var store = store(owner, "서울 종로구");
        var news = promotions.saveAndFlush(Promotion.builder().member(owner).store(store).title("소식")
                .content("본문").category(Promotion.PromotionCategory.ETC).state(Promotion.State.PUBLISHED).build());
        var carrier = FeedPost.create(profile(owner), null, NOW);
        carrier.linkNews(news, "서울", NOW);
        posts.saveAndFlush(carrier);
        long revision = news.getRevision();
        news.setContent("다른 창의 수정");
        entityManager.flush();
        var service = new StoreNewsService(new StoreNewsAvailability(true), feeds, promotions, posts, media,
                members, stores, entityManager, mock(FeedAuditRepository.class), interactions, likes);
        assertThatThrownBy(() -> service.delete(owner.getId(), news.getId(), null, revision))
                .isInstanceOfSatisfying(FeedException.class, conflict -> assertThat(conflict.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(news.getState()).isEqualTo(Promotion.State.PUBLISHED);
        assertThat(carrier.isDeleted()).isFalse();
        service.delete(owner.getId(), news.getId(), null, news.getRevision());
        assertThat(news.getState()).isEqualTo(Promotion.State.DELETED);
        assertThat(carrier.isDeleted()).isTrue();
    }

    @Test void directoryAndFiltersCountOnlyPublishedVisiblePostsAndNormalizeStoreAddresses() {
        Member author = member("public");
        FeedProfile profile = profile(author);
        Store store = store(author, "서울특별시 강남구 공개로 1");
        post(profile, "서울 강남구", null, false);
        post(profile, null, store, false);
        post(profile, "부산 해운대구", null, false);
        post(profile, null, null, false);
        post(profile, "제주 제주시", null, true);
        post(profile, "경기 수원시", null, false).delete(NOW);
        post(profile, "인천 남동구", null, false).setVisibility(true, NOW);
        FeedProfile hiddenProfile = profile(member("hidden"));
        ReflectionTestUtils.setField(hiddenProfile, "hidden", true);
        post(hiddenProfile, "대전 서구", null, false);
        entityManager.flush();

        assertThat(feeds.publicRegions()).extracting(FeedDto.RegionGroup::name).containsExactly("서울", "부산");
        assertThat(feeds.publicRegions().getFirst().count()).isEqualTo(2);
        assertThat(feeds.publicRegions().getFirst().areas()).containsExactly(new FeedDto.RegionArea("강남구", 2));
        assertThat(feeds.publicPosts(0, 20, null, false, null).getTotalElements()).isEqualTo(4);
        assertThat(feeds.publicPosts(0, 20, "서울", false, null).getTotalElements()).isEqualTo(2);
        assertThat(feeds.publicPosts(0, 20, "서울 강남구", false, null).getTotalElements()).isEqualTo(2);
    }

    @Test void revokedStoreAddressesCannotRevealDistrictsButIndependentExplicitRegionsRemainPublic() {
        Member author = member("owner");
        FeedProfile profile = profile(author);
        Store closed = store(author, "서울특별시 비공개구 비공개로 1");
        closed.softDelete();
        post(profile, null, closed, false);
        post(profile, "서울", closed, false);
        post(profile, "경기 수원시", closed, false);
        Member revokedOwner = member("revoked");
        Store revoked = store(revokedOwner, "제주특별자치도 제주시 비공개로 2");
        revokedOwner.setStatus(MemberStatus.SUSPENDED);
        revokedOwner.setSuspendedUntil(LocalDateTime.now().plusDays(1));
        post(profile, null, revoked, false);
        entityManager.flush();

        assertThat(feeds.publicRegions()).extracting(FeedDto.RegionGroup::name).containsExactly("경기", "서울");
        assertThat(feeds.publicRegions().stream().filter(group -> group.name().equals("서울")).findFirst().orElseThrow().areas()).isEmpty();
        assertThat(feeds.publicPosts(0, 20, "서울 비공개구", false, null).getTotalElements()).isZero();
        assertThat(feeds.publicPosts(0, 20, "제주", false, null).getTotalElements()).isZero();
        assertThat(feeds.publicPosts(0, 20, "경기 수원시", false, null).getTotalElements()).isEqualTo(1);
        assertThat(feeds.publicPosts(0, 20, null, false, null).getTotalElements()).isEqualTo(4);
    }

    @Test void benefitPhotosAreExcludedFromFeedAndRegionCountsEvenWhenApproved() {
        Member author = member("news");
        FeedProfile profile = profile(author);
        Store store = store(author, "서울특별시 중구 공개로 3");
        Promotion news = promotions.save(Promotion.builder().member(author).store(store).title("소식")
                .content("본문").category(Promotion.PromotionCategory.ETC).state(Promotion.State.PUBLISHED).feedEnabled(true).build());
        FeedPost carrier = FeedPost.create(profile, null, NOW);
        carrier.linkNews(news, "서울", NOW);
        posts.save(carrier);
        entityManager.flush();
        assertThat(feeds.publicRegions()).isEmpty();
        assertThat(feeds.publicPosts(0, 20, "서울 중구", false, null).getTotalElements()).isZero();
        news.setBenefitState(Promotion.BenefitState.APPROVED);
        entityManager.flush();
        assertThat(feeds.publicRegions()).isEmpty();
        assertThat(feeds.publicPosts(0, 20, "서울 중구", false, null).getTotalElements()).isZero();
        news.setFeedEnabled(true);
        author.setRole(Role.USER);
        entityManager.flush();
        assertThat(feeds.publicRegions()).isEmpty();
        assertThat(feeds.publicPosts(0, 20, "서울 중구", false, null).getTotalElements()).isZero();
    }

    @Test void popularPostsUseStoredLikesThenNewestAndExcludeHiddenPosts() {
        Member author = member("ranking");
        FeedProfile profile = profile(author);
        FeedPost first = post(profile, "서울", null, false);
        FeedPost second = post(profile, "서울", null, false);
        FeedPost newest = post(profile, "부산", null, false);
        FeedPost hidden = post(profile, "서울", null, false);
        hidden.setVisibility(true, NOW);
        for (FeedPost item : new FeedPost[]{first, second, hidden}) {
            entityManager.persist(ContentLike.create(author, item, null, NOW));
        }
        entityManager.flush();

        assertThat(feeds.publicPosts(0, 2, null, false, null, "popular").getContent())
                .extracting(FeedDto.Post::id).containsExactly(second.getId(), first.getId());
        assertThat(feeds.publicPosts(1, 2, null, false, null, "popular").getContent())
                .extracting(FeedDto.Post::id).containsExactly(newest.getId());
        assertThat(feeds.publicPosts(0, 2, null, false, null, "popular").getTotalElements()).isEqualTo(3);
        assertThat(feeds.publicPosts(0, 20, "부산", false, null, "popular").getContent())
                .extracting(FeedDto.Post::id).containsExactly(newest.getId());
        assertThat(feeds.publicPosts(0, 20, null, false, null).getContent())
                .extracting(FeedDto.Post::id).containsExactly(newest.getId(), second.getId(), first.getId());
    }

    @Test void myPostsReturnOnlyPublicInteractionCountsAndKeepTheViewersOwnLike() {
        var owner = member("post-owner");
        var author = profile(owner);
        author.setVisibility(FeedProfile.Visibility.PRIVATE);
        var other = member("post-reader");
        var reader = profile(other);
        var post = post(author, null, null, false);
        var empty = post(author, null, null, false);
        var hidden = post(author, null, null, false);
        hidden.setVisibility(true, NOW);
        post(author, null, null, true);
        var foreign = post(reader, null, null, false);
        likes.save(ContentLike.create(owner, post, null, NOW));
        likes.save(ContentLike.create(other, post, null, NOW));
        likes.save(ContentLike.create(other, foreign, null, NOW));
        comments.save(FeedComment.create(post, reader, null, "공개 댓글", null, NOW));
        var hiddenParent = comments.save(FeedComment.create(post, reader, null, "숨긴 댓글", null, NOW));
        hiddenParent.visibility(true, NOW);
        comments.save(FeedComment.create(post, reader, hiddenParent, "숨긴 답글", null, NOW));
        entityManager.flush();

        when(interactions.isEnabled()).thenReturn(true);
        var page = feeds.myPosts(owner.getId(), false, 0, 10);
        assertThat(page).extracting(FeedDto.Post::id).containsExactlyInAnyOrder(post.getId(), empty.getId(), hidden.getId());
        assertThat(page).extracting(FeedDto.Post::interactionStatus).containsExactlyInAnyOrder(
                new FeedInteractionDto.Status("POST", post.getId(), true, 2, comments.countVisible(post.getId(), LocalDateTime.now())),
                new FeedInteractionDto.Status("POST", empty.getId(), false, 0, 0), null);
        assertThat(comments.countVisible(post.getId(), LocalDateTime.now())).isEqualTo(1);
        assertThat(feeds.myPosts(owner.getId(), true, 0, 10)).singleElement().extracting(FeedDto.Post::interactionStatus).isNull();
        assertThat(feeds.myPosts(other.getId(), false, 0, 10)).singleElement().extracting(FeedDto.Post::interactionStatus)
                .isEqualTo(new FeedInteractionDto.Status("POST", foreign.getId(), true, 1, 0));

        ReflectionTestUtils.setField(author, "hidden", true);
        assertThat(feeds.myPosts(owner.getId(), false, 0, 10)).allMatch(item -> item.interactionStatus() == null);
        when(interactions.isEnabled()).thenReturn(false);
        assertThat(feeds.myPosts(other.getId(), false, 0, 10)).allMatch(item -> item.interactionStatus() == null);
    }

    @Test void profileScopeGuardsEveryActivityAndDefaultsExistingThreadsToTheirOriginalExposure() {
        var member = member("profile");
        var owner = profile(member);
        var viewer = member("profile-viewer");
        var post = post(owner, "서울", null, false);
        var visibleStore = store(member, "서울 종로구");
        store(member, "서울 성동구").softDelete();
        String address = owner.getPublicId();
        assertThat(feeds.publicProfile(address).activityAvailable()).isFalse();
        assertThat(feeds.authorPosts(address, 0, 12, null).getTotalElements()).isEqualTo(1);
        assertThatThrownBy(() -> feeds.authorComments(address, 0, 12, null)).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorReviews(address, 0, 12, null)).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorStores(address, 0, 12, null)).isInstanceOf(FeedException.class);

        owner.setVisibility(FeedProfile.Visibility.MEMBERS);
        assertThatThrownBy(() -> feeds.publicProfile(address)).isInstanceOfSatisfying(FeedException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThat(feeds.publicProfile(address, viewer.getId()).activityAvailable()).isTrue();
        assertThat(feeds.authorStores(address, 0, 12, viewer.getId()).getContent())
                .extracting(FeedDto.ProfileStore::publicId).containsExactly(visibleStore.getPublicId());
        assertThat(feeds.reviewAuthors(java.util.List.of(member.getId()), null)).isEmpty();
        assertThat(feeds.reviewAuthors(java.util.List.of(member.getId()), viewer)).containsKey(member.getId());
        assertThat(feeds.readPost(post.getId(), null).author().publicId()).isNull();
        assertThat(feeds.readPost(post.getId(), viewer.getId()).author().publicId()).isEqualTo(address);
        assertThat(feeds.authorPosts(address, 0, 12, viewer.getId()).getTotalElements()).isEqualTo(1);
        viewer.setStatus(MemberStatus.SUSPENDED);
        viewer.setSuspendedUntil(NOW.plusYears(20));
        assertThatThrownBy(() -> feeds.publicProfile(address, viewer.getId())).isInstanceOf(FeedException.class);

        owner.setVisibility(FeedProfile.Visibility.PRIVATE);
        assertThat(feeds.reviewAuthors(java.util.List.of(member.getId()), member)).isEmpty();
        assertThatThrownBy(() -> feeds.authorPosts(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorComments(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorReviews(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorStores(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThat(feeds.publicProfile(address, member.getId()).mine()).isTrue();
        assertThat(feeds.authorPosts(address, 0, 12, member.getId()).getTotalElements()).isEqualTo(1);
        assertThat(feeds.readPost(post.getId(), null).author().nickname()).isEqualTo(owner.getNickname());
        assertThat(feeds.readPost(post.getId(), null).author().publicId()).isNull();
        assertThat(feeds.readPost(post.getId(), member.getId()).author().publicId()).isEqualTo(address);
    }

    @Test void disabledControlsPreserveSavedPrivacyAndRejectNewSettings() {
        var owner = member("compat-owner");
        var profile = profile(owner);
        profile.setVisibility(FeedProfile.Visibility.PUBLIC);
        profile.setActivityVisibility(new FeedProfile.ActivityVisibility(null, null, null, FeedProfile.Visibility.PRIVATE));
        var address = profile.getPublicId();
        assertThat(feeds.publicProfile(address).activityAccess().reviews()).isFalse();
        assertThat(feeds.publicProfile(address, owner.getId()).acceptsDirectMessages()).isNull();
        assertThatThrownBy(() -> feeds.directRecipientId(address)).isInstanceOf(FeedException.class);
        var request = new FeedDto.ProfileRequest("공개 표시", "", true, null, FeedProfile.Visibility.PUBLIC, false, null, true);
        assertThatThrownBy(() -> feeds.updateProfile(owner.getId(), request)).isInstanceOf(FeedException.class);
    }

    @Test void selectingAStoreKeepsTheProfileOwnerAndPublicationFilters() {
        var member = member("store-filter-owner");
        var author = profile(member);
        author.setVisibility(FeedProfile.Visibility.PUBLIC);
        var selected = store(member, "서울 성북구");
        var deleted = store(member, "서울 송파구");
        deleted.softDelete();
        var unrelated = store(member("store-filter-other"), "서울 종로구");
        entityManager.flush();
        entityManager.clear();

        assertThat(feeds.authorStores(author.getPublicId(), 0, 12, null, selected.getPublicId())).singleElement()
                .satisfies(row -> assertThat(row.id()).isEqualTo(selected.getId()));
        assertThat(feeds.authorStores(author.getPublicId(), 0, 12, null, unrelated.getPublicId())).isEmpty();
        assertThat(feeds.authorStores(author.getPublicId(), 0, 12, null, deleted.getPublicId())).isEmpty();
    }

    @Test void profileActivityScopesAreEnforcedOnEveryReadAndPersistIndependently() {
        var member = member("activity-owner");
        var viewer = member("activity-viewer");
        var author = profile(member);
        author.setVisibility(FeedProfile.Visibility.PUBLIC);
        author.setActivityVisibility(new FeedProfile.ActivityVisibility(FeedProfile.Visibility.PRIVATE,
                FeedProfile.Visibility.MEMBERS, null, FeedProfile.Visibility.PRIVATE));
        post(author, "서울", null, false);
        store(member, "서울 종로구");
        entityManager.flush();
        entityManager.clear();

        String address = author.getPublicId();
        assertThat(feeds.publicProfile(address).activityAccess())
                .isEqualTo(new FeedDto.ActivityAccess(false, false, true, false));
        assertThat(feeds.publicProfile(address).activityVisibility()).isNull();
        assertThat(feeds.publicProfile(address, viewer.getId()).activityAccess())
                .isEqualTo(new FeedDto.ActivityAccess(false, true, true, false));
        assertThat(feeds.publicProfile(address, member.getId()).activityAccess())
                .isEqualTo(new FeedDto.ActivityAccess(true, true, true, true));
        assertThatThrownBy(() -> feeds.authorPosts(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorComments(address, 0, 12, null)).isInstanceOf(FeedException.class);
        assertThatThrownBy(() -> feeds.authorReviews(address, 0, 12, viewer.getId())).isInstanceOf(FeedException.class);
        assertThat(feeds.authorComments(address, 0, 12, viewer.getId())).isEmpty();
        assertThat(feeds.authorStores(address, 0, 12, null)).hasSize(1);
        assertThat(feeds.authorPosts(address, 0, 12, member.getId())).hasSize(1);
        assertThat(entityManager.createNativeQuery("SELECT profile_visibility FROM feed_profile WHERE public_id=?1")
                .setParameter(1, address).getSingleResult()).isEqualTo("PRIVATE");
    }

    @Test void aggregateShowsOnlyPublishedCommentsAndReviewsWithPublicDestinations() {
        var author = member("activity");
        var profile = profile(author);
        profile.setVisibility(FeedProfile.Visibility.PUBLIC);
        var host = member("host");
        var hostProfile = profile(host);
        var visiblePost = post(hostProfile, "서울", null, false);
        var draftPost = post(hostProfile, "서울", null, true);
        var visible = comments.save(FeedComment.create(visiblePost, profile, null, "공개 댓글", null, NOW));
        comments.save(FeedComment.create(draftPost, profile, null, "초안 댓글", null, NOW));
        var hiddenParent = comments.save(FeedComment.create(visiblePost, hostProfile, null, "숨긴 댓글", null, NOW));
        hiddenParent.visibility(true, NOW);
        comments.save(FeedComment.create(visiblePost, profile, hiddenParent, "숨긴 답글", null, NOW));
        var deleted = comments.save(FeedComment.create(visiblePost, profile, null, "삭제한 댓글", null, NOW));
        deleted.delete(NOW);
        var store = store(host, "서울");
        var closed = store(host, "서울");
        closed.softDelete();
        reviews.save(Review.builder().member(author).store(store).title("공개 리뷰").content("공개 내용").rating(5).createdAt(NOW).build());
        reviews.save(Review.builder().member(author).store(store).title("별칭 리뷰").content("본문").rating(5)
                .createdAt(NOW).authorAlias("땅을 파는 두더지").build());
        reviews.save(Review.builder().member(author).store(closed).title("폐점 리뷰").content("본문").rating(5).createdAt(NOW).build());
        reviews.save(Review.builder().member(author).store(store).title("숨긴 리뷰").content("본문").rating(5).createdAt(NOW).moderationHidden(true).build());
        entityManager.flush();
        entityManager.clear();

        assertThat(feeds.authorComments(profile.getPublicId(), 0, 12, null).getContent()).singleElement()
                .satisfies(comment -> {
                    assertThat(comment.getContent()).isEqualTo("공개 댓글");
                    assertThat(comment.getPublicId()).isEqualTo(visible.getPublicId());
                    assertThat(comment.getPost().getPublicId()).isEqualTo(visiblePost.getPublicId());
                });
        assertThat(feeds.authorReviews(profile.getPublicId(), 0, 12, null).getContent()).singleElement()
                .satisfies(review -> {
                    assertThat(review.storePublicId()).isEqualTo(store.getPublicId());
                    assertThat(review.title()).isEqualTo("공개 리뷰");
                    assertThat(review.review().isMine()).isFalse();
                    assertThat(review.review().getMemberId()).isNull();
                    assertThat(review.review().getReservationId()).isNull();
                    assertThat(review.review().getAuthorPublicId()).isEqualTo(profile.getPublicId());
                });
        assertThat(feeds.authorReviews(profile.getPublicId(), 0, 12, author.getId()).getContent())
                .extracting(FeedDto.ProfileReview::title).containsExactlyInAnyOrder("공개 리뷰", "별칭 리뷰");
    }

    @Test void profileReviewsPreserveTheirPagesAndPublicPhotoReferences() {
        var author = member("paged-review-author");
        var profile = profile(author);
        profile.setVisibility(FeedProfile.Visibility.PUBLIC);
        var destination = store(member("paged-review-host"), "서울");
        for (int index = 0; index < 2; index++) {
            reviews.saveAndFlush(Review.builder().member(author).store(destination).title("이전 리뷰 " + index)
                    .content("합성 공개 리뷰예요.").rating(4).createdAt(NOW).build());
        }
        var latest = Review.builder().member(author).store(destination).title("사진 리뷰")
                .content("사진이 있는 합성 리뷰예요.").rating(5).createdAt(NOW).build();
        var photo = new ReviewPhoto(latest, "synthetic-private-object.bin", "image/png", 180, 320);
        latest.getPhotos().add(photo);
        reviews.saveAndFlush(latest);
        entityManager.clear();

        var first = feeds.authorReviews(profile.getPublicId(), 0, 1, null);
        assertThat(first.getTotalElements()).isEqualTo(3);
        assertThat(first.getTotalPages()).isEqualTo(3);
        assertThat(first.getNumber()).isZero();
        assertThat(first.getContent()).singleElement().satisfies(review -> {
            assertThat(review.id()).isEqualTo(latest.getId());
            String url = "/api/reviews/" + latest.getId() + "/photos/" + photo.getId();
            assertThat(review.photos()).containsExactly(new FeedDto.ProfileReviewPhoto(photo.getId(), url, 180, 320,
                    url + "?size=thumbnail", url + "?size=display"));
        });
        var second = feeds.authorReviews(profile.getPublicId(), 1, 1, null);
        assertThat(second.getTotalElements()).isEqualTo(3);
        assertThat(second.getNumber()).isEqualTo(1);
        assertThat(second.getSize()).isEqualTo(1);
        assertThat(second.getContent()).singleElement().extracting(FeedDto.ProfileReview::title).isEqualTo("이전 리뷰 1");
    }

    private Member member(String name) {
        return members.save(Member.builder().name(name).email(name + "@region.example.invalid").role(Role.BUSINESS).termsAgreed(true).build());
    }
    private FeedProfile profile(Member member) {
        FeedProfile profile = FeedProfile.create(member, NOW);
        profile.update(member.getName(), member.getName(), "", false, NOW);
        return profiles.save(profile);
    }
    private Store store(Member member, String address) {
        return stores.save(Store.builder().owner(member).name(member.getName()).address(address).status(StoreStatus.ACTIVE).build());
    }
    private FeedPost post(FeedProfile profile, String region, Store store, boolean draft) {
        FeedPost post = FeedPost.create(profile, null, NOW);
        post.edit("본문", region, store, null, draft, NOW);
        return posts.save(post);
    }
}
