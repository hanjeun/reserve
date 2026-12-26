package kr.it.reserve.favorite.service;

import kr.it.reserve.config.updates.EntityUpdates;

import kr.it.reserve.favorite.dto.FavoriteDto;
import kr.it.reserve.favorite.entity.Favorite;
import kr.it.reserve.favorite.repository.FavoriteRepository;
import kr.it.reserve.global.error.FavoriteException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class FavoriteService {

    private final FavoriteRepository favoriteRepository;
    private final StoreRepository storeRepository;
    @Autowired(required = false)
    private EntityUpdates updates;

    @Transactional
    public FavoriteDto.ToggleResponse toggleFavorite(Long storeId, Member member) {
        Store store = storeRepository.findById(storeId)
                .orElseThrow(() -> new FavoriteException("해당 가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND));

        return apply(store, member, null);
    }

    @Transactional
    public FavoriteDto.ToggleResponse setFavorite(Long storeId, Member member, boolean selected) {
        var store = storeRepository.findByIdForUpdate(storeId)
                .filter(value -> !value.isDeleted() && !value.isSuspended())
                .orElseThrow(() -> new FavoriteException("해당 가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        return apply(store, member, selected);
    }

    private FavoriteDto.ToggleResponse apply(Store store, Member member, Boolean selected) {
        var existing = favoriteRepository.findByMemberAndStore(member, store);
        if (selected != null && selected == existing.isPresent()) return createToggleResponse(selected, store);
        return existing
                .map(favorite -> {
                    favoriteRepository.delete(favorite);
                    changed(store, member.getId());
                    log.info("Favorite removed: memberId={}, storeId={}", member.getId(), store.getId());
                    return createToggleResponse(false, store);
                })
                .orElseGet(() -> {
                    Favorite favorite = Favorite.builder()
                            .member(member)
                            .store(store)
                            .build();
                    favoriteRepository.save(favorite);
                    changed(store, member.getId());
                    log.info("Favorite added: memberId={}, storeId={}", member.getId(), store.getId());
                    return createToggleResponse(true, store);
                });
    }

    private void changed(Store store, Long memberId) {
        if (updates == null) return;
        updates.publish(EntityUpdates.Domain.FAVORITE, store.getId(), store.getId(), store.getId(),
                EntityUpdates.Operation.UPDATED, false, Set.of(memberId), false);
        if (!store.isDeleted() && !store.isSuspended()) updates.publish(EntityUpdates.Domain.STORE,
                store.getId(), null, store.getId(), EntityUpdates.Operation.UPDATED,
                true, Set.of(), false);
    }

    public FavoriteDto.StatusResponse getFavoriteStatus(Long storeId, Member member) {
        Store store = storeRepository.findById(storeId)
                .orElseThrow(() -> new FavoriteException("해당 가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND));

        boolean isFavorite = member != null && favoriteRepository.existsByMemberAndStore(member, store);
        long favoriteCount = favoriteRepository.countByStore(store);

        return FavoriteDto.StatusResponse.builder()
                .isFavorite(isFavorite)
                .favoriteCount(favoriteCount)
                .build();
    }

    public List<FavoriteDto.Response> getMyFavorites(Member member) {
        return favoriteRepository.findByMemberOrderByCreatedAtDesc(member)
                .stream()
                .map(FavoriteDto.Response::fromEntity)
                .toList();
    }

    public List<Store> getRecentPublicStores(Member member, int limit) {
        return favoriteRepository.findPublicStoresByMember(member, PageRequest.of(0, limit));
    }

    private FavoriteDto.ToggleResponse createToggleResponse(boolean isFavorite, Store store) {
        return FavoriteDto.ToggleResponse.builder()
                .isFavorite(isFavorite)
                .favoriteCount(favoriteRepository.countByStore(store))
                .build();
    }
}
