package kr.it.reserve.favorite.dto;

import kr.it.reserve.favorite.entity.Favorite;
import lombok.*;

import java.time.LocalDateTime;

public class FavoriteDto {

    private FavoriteDto() {
    }

    @Getter
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Response {
        private Long id;
        private Long storeId;
        private String storePublicId;
        private String storeName;
        private String storeDescription;
        private String storeMainImageUrl;
        private boolean squareListImage;
        private String storeCategory;
        private Double storeRating;
        private LocalDateTime createdAt;

        public static Response fromEntity(Favorite favorite) {
            return Response.builder()
                    .id(favorite.getId())
                    .storeId(favorite.getStore().getId())
                    .storePublicId(favorite.getStore().getPublicId())
                    .storeName(favorite.getStore().getName())
                    .storeDescription(favorite.getStore().getDescription())
                    .storeMainImageUrl(favorite.getStore().getMainImageUrl())
                    .squareListImage(favorite.getStore().isSquareListImage())
                    .storeCategory(favorite.getStore().getCategory())
                    .storeRating(favorite.getStore().getRating())
                    .createdAt(favorite.getCreatedAt())
                    .build();
        }
    }

    @Getter
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ToggleResponse {
        @com.fasterxml.jackson.annotation.JsonProperty("isFavorite")
        private boolean isFavorite;
        private long favoriteCount;
    }

    @Getter
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StatusResponse {
        @com.fasterxml.jackson.annotation.JsonProperty("isFavorite")
        private boolean isFavorite;
        private long favoriteCount;
    }
}
