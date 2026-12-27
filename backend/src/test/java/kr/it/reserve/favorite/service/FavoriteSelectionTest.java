package kr.it.reserve.favorite.service;

import kr.it.reserve.favorite.dto.FavoriteDto;
import kr.it.reserve.favorite.entity.Favorite;
import kr.it.reserve.favorite.repository.FavoriteRepository;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class FavoriteSelectionTest {
    @Test
    void exposesStoredCoverDimensionsForBothFavoriteViews() {
        var store = mock(Store.class);
        var favorite = mock(Favorite.class);
        when(favorite.getStore()).thenReturn(store);
        when(store.getMainImageUrl()).thenReturn("/test.jpg");
        when(store.getMainImageWidth()).thenReturn(960);
        when(store.getMainImageHeight()).thenReturn(480);

        var response = FavoriteDto.Response.fromEntity(favorite);

        assertThat(response.getStoreMainImageUrl()).isEqualTo("/test.jpg");
        assertThat(response.getStoreMainImageWidth()).isEqualTo(960);
        assertThat(response.getStoreMainImageHeight()).isEqualTo(480);
    }

    @Test
    void repeatedRequestsForTheSameStateOnlyChangeOnce() {
        var favorites = mock(FavoriteRepository.class);
        var stores = mock(StoreRepository.class);
        var service = new FavoriteService(favorites, stores);
        var store = mock(Store.class);
        var me = mock(Member.class);
        var favorite = mock(Favorite.class);
        when(stores.findByIdForUpdate(1L)).thenReturn(Optional.of(store));
        when(favorites.findByMemberAndStore(me, store)).thenReturn(Optional.empty())
                .thenReturn(Optional.of(favorite)).thenReturn(Optional.of(favorite)).thenReturn(Optional.empty());
        for (boolean selected : new boolean[]{true, true, false, false}) {
            assertThat(service.setFavorite(1L, me, selected).isFavorite()).isEqualTo(selected);
        }
        verify(favorites).save(any(Favorite.class));
        verify(favorites).delete(favorite);
        verify(stores, times(4)).findByIdForUpdate(1L);
    }
}
