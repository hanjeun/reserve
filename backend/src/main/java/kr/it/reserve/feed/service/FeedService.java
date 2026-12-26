package kr.it.reserve.feed.service;

import kr.it.reserve.member.dto.MemberBadges;

import kr.it.reserve.config.updates.EntityUpdates;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.From;
import jakarta.persistence.criteria.JoinType;
import jakarta.persistence.criteria.Predicate;
import kr.it.reserve.feed.*;
import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.feed.dto.FeedInteractionDto;
import kr.it.reserve.feed.entity.*;
import kr.it.reserve.feed.entity.FeedProfile.Visibility;
import kr.it.reserve.feed.entity.FeedProfile.Activity;
import kr.it.reserve.feed.repository.*;
import kr.it.reserve.favorite.entity.Favorite;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.global.common.EditVersion;
import kr.it.reserve.global.common.PageRequests;
import kr.it.reserve.global.persistence.CurrentLockedState;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MemberStatus;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.promotion.entity.Promotion;
import kr.it.reserve.promotion.repository.PromotionRepository;
import kr.it.reserve.promotion.StoreNewsPolicy;
import kr.it.reserve.review.service.ReviewAuthorReader;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.entity.WaitingIntakeMode;
import kr.it.reserve.store.repository.StoreRepository;
import kr.it.reserve.store.util.StoreRegionNames;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import kr.it.reserve.file.service.UploadTransactions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import java.net.URI;
import java.text.Normalizer;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.*;

@Service @RequiredArgsConstructor @Transactional(readOnly = true)
public class FeedService implements ReviewAuthorReader {
    static final String PROFILE_IMAGE_DELETION_SOURCE = "FEED_PROFILE_IMAGE";
    @Value("${reserve.profile.activity-controls-enabled:false}")
    private boolean profileControlsEnabled;
    private final FeedPolicy policy;
    private final FeedProfileRepository profiles;
    private final FeedPostRepository posts;
    private final FeedCommentRepository comments;
    private final ProfileReviewReader profileReviews;
    private final FeedMediaRepository media;
    private final MemberRepository members;
    private final StoreRepository stores;
    private final PromotionRepository promotions;
    private final FileStorageService storage;
    private final FileDeletionOutboxService fileDeletions;
    private final FeedInteractionPolicy interactionPolicy;
    private final ContentLikeRepository likes;
    private final UploadTransactions uploads;
    @Autowired(required = false)
    private EntityUpdates updates;
    @PersistenceContext private EntityManager entityManager;

    public FeedDto.Profile myProfile(Long memberId) {
        activeReader(memberId);
        return profiles.findByMember_Id(memberId).filter(profile -> !profile.isHidden() && profile.isConfigured())
                .map(profile -> profilePage(profile, memberId)).orElse(null);
    }

    @Transactional
    public FeedDto.Profile updateProfile(Long memberId, FeedDto.ProfileRequest request) {
        return saveProfile(memberId, request, null, null);
    }

    @Transactional(propagation = Propagation.NEVER)
    public FeedDto.Profile updateProfile(Long memberId, FeedDto.ProfileRequest request, MultipartFile image) {
        if (image == null) return uploads.write(() -> saveProfile(memberId, request, null, null));
        if (Boolean.TRUE.equals(request.resetPhoto())) throw FeedException.invalid("사진을 바꾸거나 기본 이미지로 변경해주세요.");
        var plan = uploads.inspect(() -> {
            if (request.activityVisibility() != null || request.acceptsDirectMessages() != null) requireProfileControls();
            if (request.visibility() == null) policy.requireEnabled();
            Member member = photoOwner(memberId);
            var profile = profiles.findByMember_Id(memberId);
            if (profile.filter(FeedProfile::isHidden).isPresent()) throw new FeedException("프로필을 변경할 수 없어요.", HttpStatus.FORBIDDEN);
            if (request.visibility() == null && profile.map(FeedProfile::getVisibility).isEmpty()) {
                throw FeedException.invalid("프로필 공개 범위를 선택해주세요.");
            }
            String revision = checkProfileVersion(profile.orElse(null), request.expectedVersion());
            return new PhotoPlan(true, member.getAuthVersion(), revision);
        });
        String key = stagePhoto(image, FileStoragePaths.userProfile(memberId));
        return uploads.write(() -> saveProfile(memberId, request, key, plan));
    }

    private Member photoOwner(Long id) {
        return members.findByIdAndDeletedAtIsNull(id)
                .filter(member -> readableMember(member) && !member.isAccountProtected())
                .orElseThrow(() -> new FeedException("현재 프로필을 변경할 수 없어요.", HttpStatus.FORBIDDEN));
    }

    private String stagePhoto(MultipartFile image, String prefix) {
        String key = storage.stageProfileImage(image, prefix);
        if (key == null) throw FeedException.invalid("업로드할 프로필 사진을 선택해주세요.");
        return key;
    }

    private void verifyPhotoOwner(Member member, int version) {
        if (member.isAccountProtected() || member.getAuthVersion() != version) {
            throw new FeedException("다시 로그인해주세요.", HttpStatus.UNAUTHORIZED);
        }
    }

    private FeedDto.Profile saveProfile(Long memberId, FeedDto.ProfileRequest request, String image, PhotoPlan plan) {
        if (request.activityVisibility() != null || request.acceptsDirectMessages() != null) requireProfileControls();
        if (request.visibility() == null) policy.requireEnabled();
        Member member = activeWriter(memberId);
        if (plan != null) verifyPhotoOwner(member, plan.version());
        String nickname = clean(request.nickname(), 30, "닉네임");
        if (nickname.isBlank() || nickname.contains("\n") || nickname.contains("\t")) throw FeedException.invalid("한 줄의 공개 닉네임을 입력해주세요.");
        String key = Normalizer.normalize(nickname, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        if (key.length() > 120) throw FeedException.invalid("다른 닉네임을 입력해주세요.");
        FeedProfile profile = profileForSave(member, request.expectedVersion());
        if (plan != null && request.expectedVersion() == null) checkProfileVersion(profile, plan.revision());
        if (profile.isHidden()) throw new FeedException("프로필을 변경할 수 없어요.", HttpStatus.FORBIDDEN);
        if (request.activityVisibility() != null && request.visibility() == null && profile.getVisibility() == null) {
            throw FeedException.invalid("프로필 공개 범위를 먼저 선택해주세요.");
        }
        if (!key.equals(profile.getNicknameKey()) && profiles.existsByNicknameKeyAndMember_IdNot(key, memberId)) {
            throw new FeedException("이미 사용 중인 닉네임이에요.", HttpStatus.CONFLICT);
        }
        String bio = clean(request.bio(), 160, "소개");
        boolean resetPhoto = Boolean.TRUE.equals(request.resetPhoto());
        String obsoleteCustom = null;
        if (request.visibility() != null || profile.getVisibility() != null) {
            updateUnifiedPhoto(profile, image, resetPhoto);
            if (request.visibility() != null) profile.setVisibility(request.visibility());
            if (request.activityVisibility() != null) profile.setActivityVisibility(request.activityVisibility());
            profile.update(nickname, key, bio, true, now());
        } else {
            if (image != null || resetPhoto) throw FeedException.invalid("프로필 공개 범위를 선택해주세요.");
            FeedDto.AvatarSource source = requestedAvatar(profile, request);
            String previous = profile.getCustomAvatarKey();
            profile.update(nickname, key, bio, source == FeedDto.AvatarSource.ACCOUNT, now());
            profile.changeAvatar(source == FeedDto.AvatarSource.ACCOUNT, source == FeedDto.AvatarSource.CUSTOM ? previous : null, now());
            if (!Objects.equals(previous, profile.getCustomAvatarKey())) obsoleteCustom = previous;
        }
        if (request.acceptsDirectMessages() != null) profile.setAcceptsDirectMessages(request.acceptsDirectMessages());
        profiles.saveAndFlush(profile);
        deleteCustomAvatar(obsoleteCustom, memberId);
        profileChanged();
        return profilePage(profile, memberId);
    }

    private FeedProfile profileForSave(Member member, String expected) {
        Long memberId = member.getId();
        if (expected == null) return profiles.findByMember_Id(memberId).orElseGet(() -> FeedProfile.create(member, now()));
        // 회원 잠금으로 최초 생성도 직렬화하고, 캐시에 있던 계정 사진과 활동 범위를 현재 값으로 다시 읽어요.
        CurrentLockedState.refresh(entityManager, member);
        if (!readableMember(member)) throw new FeedException("현재 프로필을 변경할 수 없어요.", HttpStatus.FORBIDDEN);
        var existing = profiles.findByMemberIdForUpdate(memberId);
        existing.ifPresent(profile -> CurrentLockedState.refresh(entityManager, profile));
        var profile = existing.orElseGet(() -> FeedProfile.create(member, now()));
        if (profile.isHidden()) throw new FeedException("프로필을 변경할 수 없어요.", HttpStatus.FORBIDDEN);
        checkProfileVersion(profile, expected);
        return profile;
    }

    // 전송 전에 오래된 편집을 거절하고, 전송 중 변경은 회원 잠금 안에서 다시 확인해요.
    private static String checkProfileVersion(FeedProfile profile, String expected) {
        String version = profile != null && profile.isConfigured() ? profileVersion(profile) : "new";
        if (expected != null && !expected.equals(version)) {
            throw new FeedException("프로필이나 사진이 변경됐어요. 다시 불러와 확인해 주세요.", HttpStatus.CONFLICT);
        }
        return version;
    }

    private static String profileVersion(FeedProfile profile) {
        var activity = profile.getActivityVisibility();
        return EditVersion.of("profile", profile.getPublicId(), profile.getNickname(), profile.getBio(),
                profile.isUseAccountAvatar(), profile.getCustomAvatarKey(), profile.getMember().getProfileImage(),
                profile.getVisibility(), activity.posts(), activity.comments(), activity.stores(), activity.reviews(),
                profile.isAcceptsDirectMessages());
    }

    private void updateUnifiedPhoto(FeedProfile profile, String image, boolean reset) {
        if (reset && image != null) throw FeedException.invalid("사진을 바꾸거나 기본 이미지로 변경해주세요.");
        Member member = profile.getMember();
        Long memberId = member.getId();
        String previous = member.getProfileImage();
        String custom = profile.getCustomAvatarKey();
        boolean adopt = image == null && !reset && custom != null
                && storage.isManagedFileUnderPrefix(custom, FileStoragePaths.feedProfile(memberId));
        String selected = previous;
        if (reset) selected = null;
        else if (adopt) selected = storage.getPublicUrl(custom);
        else if (image != null) {
            uploads.attach(image);
            selected = storage.getPublicUrl(image);
        }
        if (!Objects.equals(previous, selected)) {
            member.setProfileImage(selected);
            if (ownedAccountPhoto(previous, memberId)) fileDeletions.enqueue(previous, "MEMBER_PROFILE_IMAGE", memberId);
        }
        if (reset || adopt || image != null) member.setProfileImageLocked(true);
        profile.changeAvatar(true, null, now());
        if (!adopt) deleteCustomAvatar(custom, memberId);
    }

    private record PhotoPlan(boolean unified, int version, String revision) {}

    @Transactional(propagation = Propagation.NEVER)
    public FeedDto.Profile uploadProfileAvatar(Long memberId, MultipartFile image) {
        policy.requireEnabled();
        var plan = uploads.inspect(() -> {
            Member member = photoOwner(memberId);
            FeedProfile profile = writableProfile(memberId);
            return new PhotoPlan(profile.getVisibility() != null, member.getAuthVersion(), profileVersion(profile));
        });
        if (image == null || image.isEmpty()) throw FeedException.invalid("업로드할 프로필 사진을 선택해주세요.");
        String key = stagePhoto(image, plan.unified() ? FileStoragePaths.userProfile(memberId) : FileStoragePaths.feedProfile(memberId));
        return uploads.write(() -> saveAvatar(memberId, plan, key));
    }

    private FeedDto.Profile saveAvatar(Long memberId, PhotoPlan plan, String key) {
        policy.requireEnabled();
        verifyPhotoOwner(activeWriter(memberId), plan.version());
        FeedProfile profile = writableProfile(memberId);
        checkProfileVersion(profile, plan.revision());
        if (plan.unified()) return saveUnifiedAvatar(profile, key, false);
        String previous = profile.getCustomAvatarKey();
        uploads.attach(key);
        profile.changeAvatar(false, key, now());
        profiles.saveAndFlush(profile);
        if (!Objects.equals(previous, key)) deleteCustomAvatar(previous, memberId);
        profileChanged();
        return profileDto(profile, memberId);
    }

    @Transactional
    public FeedDto.Profile deleteProfileAvatar(Long memberId) {
        policy.requireEnabled(); activeWriter(memberId); FeedProfile profile = writableProfile(memberId);
        if (profile.getVisibility() != null) return saveUnifiedAvatar(profile, null, true);
        String previous = profile.getCustomAvatarKey();
        profile.changeAvatar(false, null, now());
        profiles.saveAndFlush(profile);
        deleteCustomAvatar(previous, memberId);
        profileChanged();
        return profileDto(profile, memberId);
    }

    private FeedDto.Profile saveUnifiedAvatar(FeedProfile profile, String image, boolean reset) {
        updateUnifiedPhoto(profile, image, reset);
        profiles.saveAndFlush(profile);
        profileChanged();
        return profilePage(profile, profile.getMember().getId());
    }

    private FeedDto.AvatarSource requestedAvatar(FeedProfile profile, FeedDto.ProfileRequest request) {
        FeedDto.AvatarSource source = request.avatarSource();
        if (source == null && request.useAccountAvatar() != null) {
            source = request.useAccountAvatar() ? FeedDto.AvatarSource.ACCOUNT
                    : profile.getCustomAvatarKey() == null ? FeedDto.AvatarSource.NONE : FeedDto.AvatarSource.CUSTOM;
        }
        if (source == null) source = profile.isConfigured() ? avatarSource(profile) : FeedDto.AvatarSource.ACCOUNT;
        if (source == FeedDto.AvatarSource.CUSTOM && (profile.getCustomAvatarKey() == null
                || !storage.isManagedFileUnderPrefix(profile.getCustomAvatarKey(), FileStoragePaths.feedProfile(profile.getMember().getId())))) {
            throw FeedException.invalid("피드 프로필 사진을 먼저 업로드해주세요.");
        }
        return source;
    }

    private void deleteCustomAvatar(String key, Long memberId) {
        if (key != null && storage.isManagedFileUnderPrefix(key, FileStoragePaths.feedProfile(memberId))) {
            fileDeletions.enqueue(key, PROFILE_IMAGE_DELETION_SOURCE, memberId);
        }
    }

    public FeedDto.Profile publicProfile(String publicId) {
        return publicProfile(publicId, null);
    }

    public FeedDto.Profile publicProfile(String publicId, Long viewer) {
        return profilePage(profileForViewer(publicId, viewer), viewer);
    }

    private void requireProfileControls() {
        if (!profileControlsEnabled) throw new FeedException("프로필 활동 설정을 준비하고 있어요.", HttpStatus.SERVICE_UNAVAILABLE);
    }

    public Long directRecipientId(String publicId) {
        requireProfileControls();
        return profiles.findMemberIdByPublicId(normalizedProfileId(publicId)).orElseThrow(FeedException::missing);
    }

    public void requireDirectMessagePermission(Long recipientId, Long viewerId) {
        FeedProfile profile = profiles.findByMemberIdForUpdate(recipientId).orElseThrow(FeedException::missing);
        if (!canStartDirectMessage(profile, viewerId)) {
            throw new FeedException("현재 새 대화를 받을 수 없는 프로필이에요.", HttpStatus.FORBIDDEN);
        }
    }

    public boolean canStartDirectMessage(Long recipientId, Long viewerId) {
        return profiles.findByMember_Id(recipientId).filter(profile -> canStartDirectMessage(profile, viewerId)).isPresent();
    }

    private boolean canStartDirectMessage(FeedProfile profile, Long viewerId) {
        return profileControlsEnabled && viewerId != null && !viewerId.equals(profile.getMember().getId()) && profile.isConfigured()
                && !profile.isHidden() && readableMember(profile.getMember()) && !profile.getMember().isAccountProtected()
                && profile.isAcceptsDirectMessages()
                && (profile.getVisibility() == Visibility.PUBLIC || profile.getVisibility() == Visibility.MEMBERS);
    }

    FeedProfile profileForViewer(String publicId, Long viewer) {
        FeedProfile profile = publicAuthor(publicId);
        if (Objects.equals(viewer, profile.getMember().getId())) return profile;
        if (profile.getVisibility() == Visibility.PRIVATE) throw FeedException.missing();
        if (profile.getVisibility() == Visibility.MEMBERS) {
            if (viewer == null) throw new FeedException("로그인한 회원에게 공개된 프로필이에요.", HttpStatus.FORBIDDEN);
            activeReader(viewer);
        }
        return profile;
    }

    private FeedProfile profileForActivity(String publicId, Long viewer, Activity activity) {
        FeedProfile profile = profileForViewer(publicId, viewer);
        if (Objects.equals(viewer, profile.getMember().getId())) return profile;
        Visibility audience = profile.activityAudience(activity);
        if (!permitsActivity(audience, viewer)) throw FeedException.missing();
        if (audience == Visibility.MEMBERS && profile.getVisibility() != Visibility.MEMBERS) activeReader(viewer);
        return profile;
    }

    private static boolean permitsActivity(Visibility audience, Long viewer) {
        return audience == Visibility.PUBLIC || audience == Visibility.MEMBERS && viewer != null;
    }

    public Page<FeedDto.Post> publicPosts(int page, int size, String region, boolean favoriteOnly, Long viewer) {
        return publicPosts(page, size, region, favoriteOnly, viewer, "latest");
    }

    public Page<FeedDto.Post> publicPosts(int page, int size, String region, boolean favoriteOnly, Long viewer, String sort) {
        policy.requireEnabled(); String selectedRegion = FeedPolicy.region(region);
        if (!"latest".equals(sort) && !"popular".equals(sort)) throw FeedException.invalid("피드 정렬을 다시 선택해주세요.");
        if (favoriteOnly) {
            if (viewer == null) throw new FeedException("찜한 가게 소식은 로그인 후 볼 수 있어요.", HttpStatus.UNAUTHORIZED);
            activeReader(viewer);
        }
        var specification = publicSpecification(selectedRegion, null, favoriteOnly ? viewer : null);
        var bounds = PageRequests.bounded(page, size);
        if ("popular".equals(sort)) specification = specification.and(popularityOrder());
        else bounds = bounds.withSort(Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        return posts.findAll(specification, bounds)
                .map(post -> postDto(post, viewer));
    }

    static Specification<FeedPost> popularityOrder() {
        return (root, query, cb) -> {
            if (query != null && FeedPost.class.equals(query.getResultType())) {
                var count = query.subquery(Long.class);
                var like = count.from(ContentLike.class);
                count.select(cb.count(like)).where(cb.equal(like.get("post"), root));
                query.orderBy(cb.desc(count), cb.desc(root.get("createdAt")), cb.desc(root.get("id")));
            }
            return cb.conjunction();
        };
    }

    public List<FeedDto.RegionGroup> publicRegions() {
        policy.requireEnabled();
        var cb = entityManager.getCriteriaBuilder();
        var query = cb.createTupleQuery();
        var root = query.from(FeedPost.class);
        var store = root.join("store", JoinType.LEFT);
        // 일반 글의 연결 가게가 비공개가 되면 그 주소를 지역 집계에도 사용하지 않는다.
        var address = cb.<String>selectCase().when(visibleStore(store, cb, LocalDateTime.now(Clock.systemDefaultZone())),
                store.<String>get("address")).otherwise(cb.nullLiteral(String.class));
        var region = root.<String>get("region");
        query.multiselect(region.alias("region"), address.alias("address"), cb.count(root).alias("count"))
                .where(publicSpecification(null, null, null).toPredicate(root, query, cb)).groupBy(region, address);
        Map<String, Long> counts = new HashMap<>();
        Map<String, Map<String, Long>> areas = new HashMap<>();
        for (var row : entityManager.createQuery(query).getResultList()) {
            String selected = resolvedRegion(row.get("region", String.class), row.get("address", String.class));
            if (selected == null) continue;
            String[] parts = selected.split(" ");
            long count = row.get("count", Long.class);
            counts.merge(parts[0], count, Long::sum);
            if (parts.length == 2) areas.computeIfAbsent(parts[0], ignored -> new HashMap<>()).merge(parts[1], count, Long::sum);
        }
        return counts.entrySet().stream().map(group -> new FeedDto.RegionGroup(group.getKey(), group.getValue(),
                areas.getOrDefault(group.getKey(), Map.of()).entrySet().stream()
                        .map(area -> new FeedDto.RegionArea(area.getKey(), area.getValue()))
                        .sorted(Comparator.comparingLong(FeedDto.RegionArea::count).reversed().thenComparing(FeedDto.RegionArea::name)).toList()))
                .sorted(Comparator.comparingLong(FeedDto.RegionGroup::count).reversed().thenComparing(FeedDto.RegionGroup::name)).toList();
    }

    static String resolvedRegion(String explicitRegion, String publicAddress) {
        String selected;
        try { selected = FeedPolicy.region(explicitRegion); }
        catch (FeedException ignored) { return null; }
        String[] address = StoreRegionNames.addressParts(publicAddress);
        if (address.length == 0 || !FeedPolicy.REGIONS.contains(address[0])) return selected;
        if (selected != null && (selected.contains(" ") || !selected.equals(address[0]))) return selected;
        String derived = address[0];
        if (address.length > 1 && address[1].matches("[가-힣A-Za-z0-9·-]+") && derived.length() + address[1].length() + 1 <= 50) derived += " " + address[1];
        return derived;
    }

    public Page<FeedDto.Post> authorPosts(String publicId, int page, int size, Long viewer) {
        policy.requireEnabled(); FeedProfile profile = profileForActivity(publicId, viewer, Activity.POSTS);
        return posts.findAll(publicSpecification(null, profile.getId(), null),
                PageRequests.bounded(page, size).withSort(Sort.by(Sort.Direction.DESC, "createdAt", "id")))
                .map(post -> postDto(post, viewer));
    }

    Page<FeedComment> authorComments(String publicId, int page, int size, Long viewer) {
        policy.requireEnabled();
        FeedProfile profile = profileForActivity(publicId, viewer, Activity.COMMENTS);
        return comments.publishedByProfile(profile.getId(), now(), PageRequests.bounded(page, size));
    }

    public Page<FeedDto.ProfileReview> authorReviews(String publicId, int page, int size, Long viewer) {
        FeedProfile profile = profileForActivity(publicId, viewer, Activity.REVIEWS);
        Long memberId = profile.getMember().getId();
        boolean mine = Objects.equals(viewer, memberId);
        Member reader = mine ? profile.getMember() : viewer == null ? null : members.findById(viewer).orElse(null);
        var author = reviewAuthors(List.of(memberId), reader).get(memberId);
        return profileReviews.findPublished(memberId, mine, now(), PageRequests.bounded(page, size), author, viewer);
    }

    public Page<FeedDto.ProfileStore> authorStores(String publicId, int page, int size, Long viewer) {
        return authorStores(publicId, page, size, viewer, null);
    }

    public Page<FeedDto.ProfileStore> authorStores(String publicId, int page, int size, Long viewer, String selected) {
        Member owner = profileForActivity(publicId, viewer, Activity.STORES).getMember();
        var request = PageRequests.bounded(page, size);
        if (selected != null) {
            var store = stores.findByPublicIdAndOwnerIdAndStatusAndDeletedAtIsNull(selected, owner.getId(), StoreStatus.ACTIVE);
            return new PageImpl<>(request.getPageNumber() == 0
                    ? store.map(item -> List.of(profileStore(item, owner))).orElseGet(List::of) : List.of(), request, store.isPresent() ? 1 : 0);
        }
        return stores.findByOwnerIdAndStatusAndDeletedAtIsNullOrderByCreatedAtDescIdDesc(owner.getId(), StoreStatus.ACTIVE,
                request).map(store -> profileStore(store, owner));
    }

    private FeedDto.ProfileStore profileStore(Store store, Member owner) {
        return new FeedDto.ProfileStore(store.getPublicId(), store.getName(), store.getCategory(), store.getMainImageUrl(),
                MemberBadges.hasVisibleStoreVerification(owner, store.isPersonalRegistration()),
                store.isSquareListImage(), store.getId(), store.getDescription(),
                store.getRating(), store.getReviewCount(), store.getMainImageWidth(), store.getMainImageHeight());
    }

    @Override
    public Map<Long, FeedDto.Profile> reviewAuthors(Collection<Long> ids, Member viewer) {
        if (ids.isEmpty()) return Map.of();
        Map<Long, FeedDto.Profile> authors = new HashMap<>();
        for (FeedProfile profile : profiles.findByMember_IdIn(ids)) {
            Member member = profile.getMember();
            if (profile.isHidden() || !profile.isConfigured() || !readableMember(member)) continue;
            if (profile.getVisibility() == Visibility.PUBLIC || profile.getVisibility() == Visibility.MEMBERS && readableMember(viewer)) {
                authors.put(member.getId(), new FeedDto.Profile(profile.getPublicId(), profile.getNickname(), null, avatar(profile),
                        profile.isUseAccountAvatar(), avatarSource(profile)).withBadges(MemberBadges.visibleFor(member)));
            }
        }
        return authors;
    }

    public Page<FeedDto.Post> myPosts(Long memberId, boolean drafts, int page, int size) {
        policy.requireEnabled(); activeReader(memberId);
        var pageable = PageRequests.bounded(page, size);
        var result = drafts ? posts.findByProfile_Member_IdAndNewsPromotionIsNullAndStateOrderByCreatedAtDescIdDesc(memberId, FeedPost.State.DRAFT, pageable)
                : posts.findByProfile_Member_IdAndNewsPromotionIsNullAndStateNotOrderByCreatedAtDescIdDesc(memberId, FeedPost.State.DRAFT, pageable);
        var statuses = ownPostStatuses(result.getContent(), memberId);
        return result.map(post -> postDto(post, memberId, statuses.get(post.getId())));
    }

    private Map<Long, FeedInteractionDto.Status> ownPostStatuses(List<FeedPost> page, Long viewerId) {
        if (!interactionPolicy.isEnabled()) return Map.of();
        List<Long> ids = page.stream().filter(this::isPublic).map(FeedPost::getId).toList();
        if (ids.isEmpty()) return Map.of();
        Map<Long, ContentLikeRepository.PostLikeSummary> likeCounts = new HashMap<>();
        likes.summarizePostLikes(ids, viewerId).forEach(row -> likeCounts.put(row.getPostId(), row));
        Map<Long, Long> commentCounts = new HashMap<>();
        comments.countVisibleByPostIds(ids, LocalDateTime.now()).forEach(row -> commentCounts.put(row.getPostId(), row.getCommentCount()));
        Map<Long, FeedInteractionDto.Status> statuses = new HashMap<>();
        for (Long id : ids) {
            var row = likeCounts.get(id);
            statuses.put(id, new FeedInteractionDto.Status("POST", id, row != null && row.getViewerLikes() > 0,
                    row == null ? 0 : row.getLikeCount(), commentCounts.getOrDefault(id, 0L)));
        }
        return statuses;
    }

    public FeedDto.Post readPost(Long id, Long viewer) {
        policy.requireEnabled();
        return readablePost(posts.findById(id).orElseThrow(FeedException::missing), viewer);
    }

    public FeedDto.Post readPostByPublicId(java.util.UUID publicId, Long viewer) {
        policy.requireEnabled();
        return readablePost(posts.findByPublicId(publicId.toString()).orElseThrow(FeedException::missing), viewer);
    }

    private FeedDto.Post readablePost(FeedPost post, Long viewer) {
        if (post.getNewsPromotion() != null || post.getState() == FeedPost.State.DELETED) throw FeedException.missing();
        boolean mine = Objects.equals(viewer, post.getProfile().getMember().getId());
        boolean feedPublic = isPublic(post);
        if (!feedPublic && !(mine && readableMember(post.getProfile().getMember()) && !post.getProfile().isHidden())) {
            throw FeedException.missing();
        }
        return postDto(post, viewer);
    }

    @Transactional
    public FeedDto.Post create(Long memberId, FeedDto.PostRequest request) {
        policy.requireEnabled(); Member member = activeWriter(memberId); FeedProfile profile = writableProfile(memberId);
        String requestId = requestId(request.clientRequestId());
        if (requestId != null) {
            Optional<FeedPost> previous = posts.findByProfile_Member_IdAndClientRequestId(memberId, requestId);
            if (previous.isPresent()) {
                if (previous.get().getNewsPromotion() != null) throw FeedException.invalid("작성 요청을 다시 열어주세요.");
                return postDto(previous.get(), memberId);
            }
        }
        Links links = links(member, request); List<Long> ids = mediaIds(request);
        String content = content(request, ids);
        FeedPost post = FeedPost.create(profile, requestId, now());
        post.edit(content, FeedPolicy.region(request.region()), links.store(), links.promotion(), request.draft(), now());
        posts.saveAndFlush(post);
        applyMedia(post, ids, memberId);
        changed(post, false, EntityUpdates.Operation.CREATED);
        return postDto(post, memberId);
    }

    @Transactional
    public FeedDto.Post edit(Long memberId, Long id, FeedDto.PostRequest request) {
        policy.requireEnabled(); Member member = activeWriter(memberId); writableProfile(memberId);
        Links links = links(member, request);
        FeedPost post = posts.findForUpdate(id).orElseThrow(FeedException::missing);
        requireOwner(post, memberId);
        if (post.getNewsPromotion() != null) throw new FeedException("가게 소식 편집 화면에서 수정해주세요.", HttpStatus.CONFLICT);
        if (post.getState() == FeedPost.State.DELETED) throw FeedException.missing();
        if (post.getState() == FeedPost.State.HIDDEN) throw new FeedException("숨겨진 게시물은 수정할 수 없어요.", HttpStatus.CONFLICT);
        if (request.revision() == null || request.revision() != post.getRevision()) {
            throw new FeedException("게시물이 변경됐어요. 다시 불러온 뒤 수정해주세요.", HttpStatus.CONFLICT);
        }
        boolean wasPublic = isPublic(post);
        List<Long> ids = mediaIds(request);
        post.edit(content(request, ids), FeedPolicy.region(request.region()), links.store(), links.promotion(), request.draft(), now());
        applyMedia(post, ids, memberId); posts.flush();
        changed(post, wasPublic, EntityUpdates.Operation.UPDATED);
        return postDto(post, memberId);
    }

    @Transactional
    public void delete(Long memberId, Long id, Long draftRevision) {
        delete(memberId, id, draftRevision, null);
    }

    @Transactional
    public void delete(Long memberId, Long id, Long draftRevision, Long expectedRevision) {
        policy.requireEnabled(); activeWriter(memberId);
        if (posts.newsSourceId(id).isPresent()) throw FeedException.missing();
        FeedPost post = posts.findForUpdate(id).orElseThrow(FeedException::missing); requireOwner(post, memberId);
        if (post.getNewsPromotion() != null) throw FeedException.missing();
        if (expectedRevision != null && (post.getRevision() != expectedRevision || post.getState() == FeedPost.State.DRAFT
                || post.getState() == FeedPost.State.DELETED)) {
            throw new FeedException("게시물이 변경됐어요. 다시 확인해주세요.", HttpStatus.CONFLICT);
        }
        if (post.getState() != FeedPost.State.DELETED) {
            if (draftRevision != null && (post.getState() != FeedPost.State.DRAFT || draftRevision != post.getRevision())) {
                throw new FeedException("초안이 변경됐어요. 임시보관함을 다시 확인해주세요.", HttpStatus.CONFLICT);
            }
            boolean wasPublic = isPublic(post);
            post.delete(now());
            changed(post, wasPublic, EntityUpdates.Operation.DELETED);
        }
    }

    void changed(FeedPost post, boolean wasPublic, EntityUpdates.Operation operation) {
        if (updates == null) return;
        updates.publish(EntityUpdates.Domain.FEED, post.getId(), null,
                post.getStore() == null ? null : post.getStore().getId(), operation,
                wasPublic || isPublic(post), Set.of(post.getProfile().getMember().getId()), false);
    }

    private void profileChanged() {
        if (updates == null) return;
        for (var domain : List.of(EntityUpdates.Domain.FEED,
                EntityUpdates.Domain.COMMENT)) {
            updates.publish(domain, 0L, null, null, EntityUpdates.Operation.INVALIDATED,
                    true, Set.of(), false);
        }
    }
    public Member activeWriter(Long id) {
        Member member = members.findActiveByIdForUpdate(id).orElseThrow(() -> new FeedException("로그인이 필요해요.", HttpStatus.UNAUTHORIZED));
        if (!readableMember(member)) throw new FeedException("현재 글을 작성할 수 없어요.", HttpStatus.FORBIDDEN);
        return member;
    }

    public void requireAdmin(Long id) {
        Member member = members.findByIdAndDeletedAtIsNull(id).orElseThrow(() -> new FeedException("로그인이 필요해요.", HttpStatus.UNAUTHORIZED));
        if (!readableMember(member)) throw new FeedException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
        if (member.getRole() != Role.ADMIN) throw new FeedException("접근 권한이 없어요.", HttpStatus.FORBIDDEN);
    }

    public boolean isPublic(FeedPost post) {
        return post.getNewsPromotion() == null && post.getState() == FeedPost.State.PUBLISHED && post.getProfile().isConfigured()
                && !post.getProfile().isHidden() && readableMember(post.getProfile().getMember());
    }

    public FeedDto.Post postDto(FeedPost post, Long viewer) {
        return postDto(post, viewer, null);
    }

    private FeedDto.Post postDto(FeedPost post, Long viewer, FeedInteractionDto.Status interactionStatus) {
        Promotion news = post.getNewsPromotion();
        boolean deleted = post.getState() == FeedPost.State.DELETED || (news != null && news.getState() == Promotion.State.DELETED);
        Store store = deleted ? null : post.getStore();
        FeedDto.StoreLink storeLink = StoreNewsPolicy.usable(store) ? new FeedDto.StoreLink(store.getId(), store.getName(),
                store.isReservationEnabled(), store.resolveWaitingIntakeMode() != WaitingIntakeMode.OFF, store.getPublicId(),
                MemberBadges.hasVisibleStoreVerification(store.getOwner(), store.isPersonalRegistration())) : null;
        List<FeedDto.Image> images = deleted ? List.of() : media.findByPost_IdOrderByPositionAscIdAsc(post.getId()).stream().map(this::imageDto).toList();
        return new FeedDto.Post(post.getId(), deleted ? "" : news == null ? post.getContent() : news.getContent(), deleted ? null : post.getRegion(),
                post.getCreatedAt().atOffset(ZoneOffset.UTC), post.getUpdatedAt().atOffset(ZoneOffset.UTC), post.getRevision(), post.getState().name(),
                Objects.equals(viewer, post.getProfile().getMember().getId()), profileDto(post.getProfile(), viewer), images, storeLink, null,
                deleted || news == null ? null : newsMetadata(news), deleted ? null : post.getPublicId(), interactionStatus);
    }

    public FeedDto.News newsMetadata(Promotion news) {
        return new FeedDto.News(news.getId(), news.getTitle(), news.getNewsType().name(), StoreNewsPolicy.offset(news.getStartsAt()),
                StoreNewsPolicy.offset(news.getEndsAt()), news.getConditions(), StoreNewsPolicy.period(news, now()), false, news.getRevision());
    }

    public FeedDto.Post newsSnapshot(Promotion news) {
        Store store = news.getStore();
        FeedPost carrier = FeedPost.linkedTo(news);
        return new FeedDto.Post(carrier == null ? null : carrier.getId(), news.getContent(), null, StoreNewsPolicy.offset(news.getCreatedAt()), StoreNewsPolicy.offset(news.getUpdatedAt()),
                news.getRevision(), news.getState().name(), false, new FeedDto.Profile(null, store.getName(), "", null, false), List.of(),
                new FeedDto.StoreLink(store.getId(), store.getName(), store.isReservationEnabled(),
                        store.resolveWaitingIntakeMode() != WaitingIntakeMode.OFF, store.getPublicId(),
                        MemberBadges.hasVisibleStoreVerification(store.getOwner(), store.isPersonalRegistration())), null, newsMetadata(news));
    }

    public FeedDto.Image imageDto(FeedMedia image) { return new FeedDto.Image(image.getId(), "/api/feed/media/" + image.getId(), image.getWidth(), image.getHeight()); }

    private static String normalizedProfileId(String publicId) {
        if (publicId == null) throw FeedException.missing();
        try { if (!UUID.fromString(publicId).toString().equalsIgnoreCase(publicId)) throw FeedException.missing(); }
        catch (IllegalArgumentException exception) { throw FeedException.missing(); }
        return publicId.toLowerCase(Locale.ROOT);
    }

    private FeedProfile publicAuthor(String publicId) {
        FeedProfile profile = profiles.findByPublicId(normalizedProfileId(publicId)).orElseThrow(FeedException::missing);
        if (!profile.isConfigured() || profile.isHidden() || !readableMember(profile.getMember())) throw FeedException.missing(); return profile;
    }

    public FeedProfile writableProfile(Long id) {
        FeedProfile profile = profiles.findByMember_Id(id).orElseThrow(() -> FeedException.invalid("먼저 공개 닉네임을 설정해주세요."));
        if (!profile.isConfigured()) throw FeedException.invalid("먼저 공개 닉네임을 설정해주세요.");
        if (profile.isHidden()) throw new FeedException("피드 프로필을 사용할 수 없어요.", HttpStatus.FORBIDDEN); return profile;
    }

    public void activeReader(Long id) {
        Member member = members.findByIdAndDeletedAtIsNull(id).orElseThrow(() -> new FeedException("로그인이 필요해요.", HttpStatus.UNAUTHORIZED));
        if (!readableMember(member)) throw new FeedException("현재 피드를 사용할 수 없어요.", HttpStatus.FORBIDDEN);
    }

    static boolean readableMember(Member member) { return member != null && !member.isDeleted() && !member.isSuspended() && member.isTermsAgreed(); }
    private void requireOwner(FeedPost post, Long member) { if (!Objects.equals(post.getProfile().getMember().getId(), member)) throw FeedException.missing(); }

    private Links links(Member member, FeedDto.PostRequest request) {
        if (request.promotionId() != null) throw FeedException.invalid("피드와 혜택은 별도로 작성해주세요.");
        if (request.storeId() == null) {
            return new Links(null, null);
        }
        if (member.getRole() != Role.BUSINESS) throw new FeedException("사업자 본인의 가게만 연결할 수 있어요.", HttpStatus.FORBIDDEN);
        Store store = stores.findByIdForUpdate(request.storeId()).orElseThrow(FeedException::missing);
        if (!StoreNewsPolicy.usable(store) || !Objects.equals(store.getOwner().getId(), member.getId())) {
            throw new FeedException("운영 중인 본인 가게만 연결할 수 있어요.", HttpStatus.FORBIDDEN);
        }
        return new Links(store, null);
    }

    public FeedProfile mediaProfile(Member member) {
        return profiles.findByMember_Id(member.getId()).orElseGet(() -> profiles.saveAndFlush(FeedProfile.mediaOwner(member, now())));
    }

    private List<Long> mediaIds(FeedDto.PostRequest request) {
        List<Long> ids = request.mediaIds() == null ? List.of() : request.mediaIds();
        if (ids.size() > FeedPolicy.MAX_IMAGES || ids.stream().anyMatch(id -> id == null || id <= 0) || new HashSet<>(ids).size() != ids.size()) {
            throw FeedException.invalid("사진을 다시 선택해주세요. 최대 6장까지 첨부할 수 있어요.");
        }
        return ids;
    }

    private String content(FeedDto.PostRequest request, List<Long> ids) {
        String value = clean(request.content(), 2000, "내용");
        if (!request.draft() && value.isBlank() && ids.isEmpty()) throw FeedException.invalid("글이나 사진을 추가해주세요.");
        return value;
    }

    public void applyMedia(FeedPost post, List<Long> ids, Long owner) {
        // 동일 회원의 수정·파기는 회원 잠금에서 직렬화한다. 요청 순서와 잠금 순서는 분리한다.
        Map<Long, FeedMedia> locked = new HashMap<>();
        for (Long id : ids.stream().sorted().toList()) {
            FeedMedia item = media.findForUpdate(id).orElseThrow(() -> FeedException.invalid("첨부 사진을 찾을 수 없어요."));
            if (!Objects.equals(item.getMember().getId(), owner)
                    || item.getComment() != null || item.getOriginalCommentId() != null
                    || (item.getOriginalPostId() != null && !Objects.equals(item.getOriginalPostId(), post.getId()))
                    || (item.getPost() != null && !Objects.equals(item.getPost().getId(), post.getId()))) {
                throw FeedException.invalid("다른 게시물의 사진은 사용할 수 없어요.");
            }
            locked.put(id, item);
        }
        for (FeedMedia previous : media.findByPost_IdOrderByPositionAscIdAsc(post.getId())) if (!locked.containsKey(previous.getId())) previous.detach(now());
        for (int i = 0; i < ids.size(); i++) locked.get(ids.get(i)).attach(post, i);
        media.flush();
    }

    FeedDto.Profile profileDto(FeedProfile profile, Long viewer) {
        boolean mine = Objects.equals(viewer, profile.getMember().getId());
        boolean showPhoto = profile.getVisibility() == null || profile.getVisibility() == Visibility.PUBLIC;
        boolean linkable = showPhoto || mine || profile.getVisibility() == Visibility.MEMBERS && viewer != null;
        return new FeedDto.Profile(linkable ? profile.getPublicId() : null, profile.getNickname(), null, showPhoto ? avatar(profile) : null,
                profile.isUseAccountAvatar(), showPhoto ? avatarSource(profile) : FeedDto.AvatarSource.NONE,
                null, null, null, linkable ? MemberBadges.visibleFor(profile.getMember()) : null, null, null, null,
                linkable && canStartDirectMessage(profile, viewer) ? Boolean.TRUE : null);
    }

    private FeedDto.Profile profilePage(FeedProfile profile, Long viewer) {
        boolean mine = Objects.equals(viewer, profile.getMember().getId());
        var access = new FeedDto.ActivityAccess(mine || permitsActivity(profile.activityAudience(Activity.POSTS), viewer),
                mine || permitsActivity(profile.activityAudience(Activity.COMMENTS), viewer),
                mine || permitsActivity(profile.activityAudience(Activity.STORES), viewer),
                mine || permitsActivity(profile.activityAudience(Activity.REVIEWS), viewer));
        return new FeedDto.Profile(profile.getPublicId(), profile.getNickname(), profile.getBio(), avatar(profile),
                profile.isUseAccountAvatar(), avatarSource(profile), mine ? profile.getVisibility() : null,
                mine || profile.getVisibility() != null, mine, MemberBadges.visibleFor(profile.getMember()),
                mine && profileControlsEnabled ? profile.getActivityVisibility() : null, access,
                mine && profileControlsEnabled ? profile.isAcceptsDirectMessages() : null,
                canStartDirectMessage(profile, viewer) ? Boolean.TRUE : null, mine ? profileVersion(profile) : null);
    }

    private FeedDto.AvatarSource avatarSource(FeedProfile profile) {
        return profile.getCustomAvatarKey() != null ? FeedDto.AvatarSource.CUSTOM
                : profile.isUseAccountAvatar() ? FeedDto.AvatarSource.ACCOUNT : FeedDto.AvatarSource.NONE;
    }

    private String avatar(FeedProfile profile) {
        if (!profile.isConfigured() || profile.isHidden() || !readableMember(profile.getMember())) return null;
        if (profile.getCustomAvatarKey() != null) {
            return storage.isManagedFileUnderPrefix(profile.getCustomAvatarKey(), FileStoragePaths.feedProfile(profile.getMember().getId()))
                    ? storage.getPublicUrl(profile.getCustomAvatarKey()) : null;
        }
        if (!profile.isUseAccountAvatar()) return null;
        String candidate = profile.getMember().getProfileImage();
        if (candidate == null || candidate.isBlank()) return null;
        if (ownedAccountPhoto(candidate, profile.getMember().getId())) {
            return candidate.startsWith("https://") ? candidate : storage.getPublicUrl(candidate);
        }
        try {
            URI uri = URI.create(candidate); String host = uri.getHost();
            if ("https".equalsIgnoreCase(uri.getScheme()) && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                    && host != null && Set.of("lh3.googleusercontent.com", "lh4.googleusercontent.com", "lh5.googleusercontent.com", "lh6.googleusercontent.com", "k.kakaocdn.net", "phinf.pstatic.net").contains(host.toLowerCase(Locale.ROOT))) return candidate;
        } catch (IllegalArgumentException ignored) { /* 잘못된 계정 사진은 피드 프로필에서 제외한다. */ }
        return null;
    }

    private boolean ownedAccountPhoto(String image, Long memberId) {
        return image != null && (storage.isManagedFileUnderPrefix(image, FileStoragePaths.userProfile(memberId))
                || storage.isManagedFileUnderPrefix(image, FileStoragePaths.feedProfile(memberId)));
    }

    /** 사진 조회나 조회수 변경 없이 같은 공개 조회 조건을 재사용한다. */
    public Specification<FeedPost> publicSearchSpecification() {
        policy.requireEnabled();
        return publicSpecification(null, null, null);
    }

    private Specification<FeedPost> publicSpecification(String region, Long author, Long favoriteMember) {
        // 기존 제재 기산일은 systemDefaultZone으로 저장한다. 새 피드 UTC 날짜와 섞지 않는다.
        LocalDateTime timestamp = LocalDateTime.now(Clock.systemDefaultZone());
        return (root, query, cb) -> {
            var profile = root.join("profile"); var member = profile.join("member");
            var active = cb.or(cb.equal(member.get("status"), MemberStatus.ACTIVE),
                    cb.and(cb.equal(member.get("status"), MemberStatus.SUSPENDED), cb.lessThan(member.get("suspendedUntil"), timestamp)));
            var predicate = cb.and(cb.equal(root.get("state"), FeedPost.State.PUBLISHED), cb.isFalse(profile.get("hidden")),
                    cb.isNull(member.get("deletedAt")), cb.isTrue(member.get("termsAgreed")), active);
            // 혜택 사진의 내부 저장 행은 공개 피드·지역 집계·작성자 목록에 포함하지 않는다.
            predicate = cb.and(predicate, cb.isNull(root.get("newsPromotion")), cb.notEqual(profile.get("nickname"), ""));
            if (region != null) {
                var selected = cb.or(cb.equal(root.get("region"), region), cb.like(root.get("region"), region + " %"));
                String[] parts = region.split(" ");
                // 게시물의 지역이 없거나 시도만 있으면 현재 공개 가능한 연결 가게의 주소를 사용한다.
                var linkedStore = root.join("store", JoinType.LEFT);
                var addresses = StoreRegionNames.variants(parts[0]).stream()
                        .map(name -> parts.length == 2 ? name + " " + parts[1] : name)
                        .map(prefix -> cb.or(cb.equal(linkedStore.get("address"), prefix), cb.like(linkedStore.get("address"), prefix + " %")))
                        .toArray(Predicate[]::new);
                var fallback = parts.length == 2 ? cb.or(cb.isNull(root.get("region")), cb.equal(root.get("region"), parts[0]))
                        : cb.isNull(root.get("region"));
                selected = cb.or(selected, cb.and(fallback, visibleStore(linkedStore, cb, timestamp), cb.or(addresses)));
                predicate = cb.and(predicate, selected);
            }
            if (author != null) predicate = cb.and(predicate, cb.equal(profile.get("id"), author));
            if (favoriteMember != null) {
                var store = root.join("store", JoinType.INNER); var storeOwner = store.join("owner");
                var favorite = query.subquery(Long.class); var item = favorite.from(Favorite.class);
                favorite.select(item.get("id")).where(cb.equal(item.get("member").get("id"), favoriteMember), cb.equal(item.get("store").get("id"), store.get("id")));
                var activeStore = cb.or(cb.equal(store.get("status"), StoreStatus.ACTIVE),
                        cb.and(cb.equal(store.get("status"), StoreStatus.SUSPENDED), cb.lessThan(store.get("suspendedUntil"), timestamp)));
                var activeOwner = cb.or(cb.equal(storeOwner.get("status"), MemberStatus.ACTIVE),
                        cb.and(cb.equal(storeOwner.get("status"), MemberStatus.SUSPENDED), cb.lessThan(storeOwner.get("suspendedUntil"), timestamp)));
                predicate = cb.and(predicate, cb.isNull(store.get("deletedAt")), activeStore, cb.isNull(storeOwner.get("deletedAt")),
                        cb.isTrue(storeOwner.get("termsAgreed")), activeOwner, cb.exists(favorite));
            }
            return predicate;
        };
    }

    private static Predicate visibleStore(From<?, ?> store, CriteriaBuilder cb, LocalDateTime timestamp) {
        var owner = store.join("owner", JoinType.LEFT);
        var activeStore = cb.or(cb.equal(store.get("status"), StoreStatus.ACTIVE),
                cb.and(cb.equal(store.get("status"), StoreStatus.SUSPENDED), cb.lessThan(store.get("suspendedUntil"), timestamp)));
        var activeOwner = cb.or(cb.equal(owner.get("status"), MemberStatus.ACTIVE),
                cb.and(cb.equal(owner.get("status"), MemberStatus.SUSPENDED), cb.lessThan(owner.get("suspendedUntil"), timestamp)));
        return cb.and(cb.isNotNull(store.get("id")), cb.isNull(store.get("deletedAt")), activeStore, cb.isNull(owner.get("deletedAt")),
                cb.isTrue(owner.get("termsAgreed")), activeOwner);
    }

    static String clean(String value, int max, String label) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.length() > max || normalized.codePoints().anyMatch(code -> Character.isISOControl(code) && code != '\n' && code != '\t')) {
            throw FeedException.invalid(label + "을 다시 입력해주세요.");
        }
        return normalized;
    }
    static LocalDateTime now() { return LocalDateTime.now(ZoneOffset.UTC); }
    private String requestId(String value) {
        if (value == null) return null;
        try {
            String normalized = UUID.fromString(value).toString();
            if (!normalized.equalsIgnoreCase(value)) throw FeedException.invalid("작성 요청을 다시 열어주세요.");
            return normalized;
        } catch (IllegalArgumentException exception) { throw FeedException.invalid("작성 요청을 다시 열어주세요."); }
    }
    private record Links(Store store, Promotion promotion) {}
}
