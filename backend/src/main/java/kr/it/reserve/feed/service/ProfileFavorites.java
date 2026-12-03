package kr.it.reserve.feed.service;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import kr.it.reserve.feed.FeedException;
import kr.it.reserve.feed.FeedInteractionPolicy;
import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.feed.entity.FeedProfile.Visibility;
import kr.it.reserve.feed.entity.ProfileFavorite;
import kr.it.reserve.feed.repository.ProfileFavoriteRepository;
import kr.it.reserve.global.common.PageRequests;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDateTime;

@Service @RequiredArgsConstructor @Transactional(readOnly = true)
public class ProfileFavorites {
    private final FeedService feeds;
    private final FeedInteractionPolicy policy;
    private final ProfileFavoriteRepository favorites;
    private final EntityManager entities;

    public Page<FeedDto.Profile> list(Long viewer, int page, int size) {
        policy.requireEnabled();
        feeds.activeReader(viewer);
        return favorites.visibleToOwner(viewer, Visibility.PRIVATE, LocalDateTime.now(), PageRequests.bounded(page, size))
                .map(profile -> feeds.profileDto(profile, viewer));
    }

    public boolean saved(Long viewer, String publicId) {
        policy.requireEnabled();
        feeds.activeReader(viewer);
        var profile = feeds.profileForViewer(publicId, viewer);
        return favorites.existsByMember_IdAndProfile_Id(viewer, profile.getId());
    }

    @Transactional
    public boolean set(Long viewer, String publicId, boolean liked) {
        policy.requireEnabled();
        Member owner = entities.find(Member.class, viewer, LockModeType.PESSIMISTIC_WRITE);
        if (!FeedService.readableMember(owner)) throw FeedException.missing();
        if (!liked) {
            favorites.deleteByMember_IdAndProfile_PublicId(viewer, publicId);
            return false;
        }
        var profile = feeds.profileForViewer(publicId, viewer);
        if (viewer.equals(profile.getMember().getId())) throw FeedException.invalid("다른 사람의 프로필에 좋아요를 누를 수 있어요.");
        if (!favorites.existsByMember_IdAndProfile_Id(viewer, profile.getId())) favorites.save(new ProfileFavorite(owner, profile));
        return true;
    }
}
