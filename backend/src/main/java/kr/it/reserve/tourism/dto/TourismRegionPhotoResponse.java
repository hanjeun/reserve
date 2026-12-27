package kr.it.reserve.tourism.dto;

import kr.it.reserve.tourism.entity.TourismRegionPhoto;

import java.time.LocalDateTime;

/** 사진은 지역별 프록시로 제공하고 출처에는 확인된 공급자 주소를 표시해요. */
public record TourismRegionPhotoResponse(
        String region,
        String imageUrl,
        String provider,
        String workTitle,
        String sourceUrl,
        String license,
        String contentId,
        LocalDateTime checkedAt
) {
    public static TourismRegionPhotoResponse from(TourismRegionPhoto photo, String sourceUrl) {
        return new TourismRegionPhotoResponse(
                photo.getRegionCode(),
                "/api/tourism/region-photos/" + photo.getRegionCode() + "/image",
                photo.getProviderName(),
                photo.getWorkTitle(),
                sourceUrl,
                photo.getLicenseType(),
                photo.getContentId(),
                photo.getCheckedAt()
        );
    }
}
