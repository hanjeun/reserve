package kr.it.reserve.store.dto;

import kr.it.reserve.member.dto.MemberBadges;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.store.entity.Store;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class StoreResponse {
    
    private Long id;
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private String publicId;
    private boolean personalRegistration;
    private String name;
    private String description;
    private String address;
    private String zipCode;
    private String addressDetail;
    private Double latitude;
    private Double longitude;
    private String phone;
    private String category;
    private String serviceDomain;
    private String mainImageUrl;
    private boolean squareListImage;
    private Integer mainImageWidth;
    private Integer mainImageHeight;
    private List<String> detailImageUrls;
    private List<ImageMeta> detailImageMeta;
    private List<String> keywords;
    
    @JsonFormat(pattern = "HH:mm")
    private LocalTime openTime;

    @JsonFormat(pattern = "HH:mm")
    private LocalTime closeTime;

    @JsonFormat(pattern = "HH:mm")
    private LocalTime breakStartTime;

    @JsonFormat(pattern = "HH:mm")
    private LocalTime breakEndTime;
    
    private Double rating;
    private Integer reviewCount;

    // 예약금 검증은 저장 경계의 StoreService에서 수행한다.
    private Integer noShowDeposit;  // 노쇼 방지금
    
    private Integer fullRefundDays;     // 전액 환불 가능 일수
    private Integer partialRefundDays;  // 부분 환불 가능 일수
    private Integer partialRefundRate;  // 부분 환불 비율 (%)

    private Integer maxCapacityPerSlot;
    private Boolean autoApprovalEnabled;
    private Boolean autoCompletionEnabled;
    private Integer serviceDurationMinutes;
    private Integer bookingDeadlineHours;
    private Integer paymentTimeoutMinutes;
    private Integer reservationSlotMinutes;
    /**
     * 예약 방식 — {@code SLOT} · {@code SESSION} · {@code DAY}.
     * <b>항상 값이 있다</b>({@code resolveBookingType} 이 null 을 SLOT 으로 흡수한다) —
     * 화면이 null 분기를 하지 않아도 되게 만든 것이다.
     */
    private String bookingType;

    /** SESSION 전용 회차 시각("11:00"). 다른 방식이면 빈 목록. */
    private List<String> sessionTimes;

    /** 운영 시작일(ISO). null = 제한 없음. 화면이 달력에서 이 날 이전을 막는 데 쓴다. */
    private String openDate;

    /** 운영 종료일(ISO). 당일까지 영업. null = 무기한. */
    private String closeDate;

    private Integer nearbyRadiusKm;
    private Boolean allowLatePayment;
    private Boolean allowDuplicateReservation;
    private Boolean emailNotificationEnabled;
    private Boolean imageAutoplayEnabled;

    private String waitingIntakeMode;
    private Boolean waitingPaused;
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private Long waitingTeams;
    private Boolean reservationEnabled;

    // 달력 표시에도 서버의 휴무·예약 범위 설정을 사용한다.
    private List<Integer> closedDays;
    private List<String> closedDates;
    private Integer maxAdvanceBookingDays;
    private BookingOpeningResponse bookingOpening;

    public record BookingOpeningResponse(LocalDateTime opensAt, LocalDate from, LocalDate to, long serverTime) {
        static BookingOpeningResponse of(Store store) {
            var opening = store.getBookingOpening();
            return opening == null ? null : new BookingOpeningResponse(opening.getOpensAt(), opening.getFrom(), opening.getTo(),
                    System.currentTimeMillis());
        }
    }

    private LocalDateTime createdAt;
    private Long ownerId;  // 소유자 ID (프론트 권한 검증용)
    private boolean verifiedBusiness;

    // 제재 상태 (관리자 목록/소유자 화면용)
    private String status;            // ACTIVE | SUSPENDED | BANNED
    private String suspendedUntil;    // SUSPENDED일 때만 값 존재, BANNED/ACTIVE는 null
    private String suspendReason;

    // 이미지 원본 크기 (프론트 스켈레톤이 실제 비율대로 미리 그려지게 해서 레이아웃 튐 방지용)
    @Getter
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ImageMeta {
        private String url;
        private Integer width;
        private Integer height;
    }

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    // Store.detailImagesMeta(JSON, url 없이 width/height만 배열)를 detailImages(URL 리스트)와
    // 순서대로 짝지어 프론트가 바로 쓸 수 있는 List<ImageMeta>로 변환.
    // 파싱 실패하거나 개수가 안 맞으면 빈 리스트로 처리(옛날 데이터처럼 meta가 없는 경우와 동일하게 취급 —
    // 잘못 짝지어진 값을 내려주는 것보다 비율 힌트가 아예 없는 게 안전함).
    private static List<ImageMeta> parseDetailImageMeta(List<String> urls, String metaJson) {
        if (urls == null || urls.isEmpty() || metaJson == null || metaJson.isBlank()) {
            return Collections.emptyList();
        }
        try {
            List<Map<String, Integer>> parsed = OBJECT_MAPPER.readValue(
                    metaJson, new TypeReference<List<Map<String, Integer>>>() {});
            if (parsed.size() != urls.size()) {
                return Collections.emptyList();
            }
            List<ImageMeta> result = new ArrayList<>();
            for (int i = 0; i < urls.size(); i++) {
                Map<String, Integer> m = parsed.get(i);
                result.add(ImageMeta.builder().url(urls.get(i)).width(m.get("width")).height(m.get("height")).build());
            }
            return result;
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    public static StoreResponse fromWaitingDirectory(Store store, long waitingTeams) {
        StoreResponse response = fromPublicEntity(store);
        response.waitingTeams = waitingTeams;
        return response;
    }

    public static StoreResponse fromPublicEntity(Store store) {
        StoreResponse response = fromEntity(store);
        response.suspendReason = null;
        return response;
    }

    public static StoreResponse fromEntity(Store store) {
        List<String> detailUrls = store.getDetailImageList();
        return StoreResponse.builder()
                .id(store.getId())
                .publicId(store.getPublicId())
                .personalRegistration(store.isPersonalRegistration())
                .name(store.getName())
                .description(store.getDescription())
                .address(store.getAddress())
                .zipCode(store.getZipCode())
                .addressDetail(store.getAddressDetail())
                .latitude(store.getLatitude())
                .longitude(store.getLongitude())
                .phone(store.getPhone())
                .category(store.getCategory())
                .serviceDomain(store.resolveServiceDomain().name())
                .mainImageUrl(store.getMainImageUrl())
                .squareListImage(store.isSquareListImage())
                .mainImageWidth(store.getMainImageWidth())
                .mainImageHeight(store.getMainImageHeight())
                .detailImageUrls(detailUrls)
                .detailImageMeta(parseDetailImageMeta(detailUrls, store.getDetailImagesMeta()))
                .keywords(store.getKeywordList())
                .openTime(store.getOpenTime())
                .closeTime(store.getCloseTime())
                .breakStartTime(store.getBreakStartTime())
                .breakEndTime(store.getBreakEndTime())
                .rating(store.getRating())
                .reviewCount(store.getReviewCount())
                .noShowDeposit(store.getNoShowDeposit())
                .fullRefundDays(store.getFullRefundDays())
                .partialRefundDays(store.getPartialRefundDays())
                .partialRefundRate(store.getPartialRefundRate())
                .maxCapacityPerSlot(store.getMaxCapacityPerSlot())
                .autoApprovalEnabled(store.getAutoApprovalEnabled())
                .autoCompletionEnabled(store.getAutoCompletionEnabled())
                .serviceDurationMinutes(kr.it.reserve.reservation.service.ReservationCompletionPolicy.storedDuration(store.getServiceDurationMinutes()))
                .bookingDeadlineHours(store.getBookingDeadlineHours())
                .paymentTimeoutMinutes(store.getPaymentTimeoutMinutes())
                .reservationSlotMinutes(store.getReservationSlotMinutes())
                .nearbyRadiusKm(store.getNearbyRadiusKm())
                .allowLatePayment(store.getAllowLatePayment())
                .allowDuplicateReservation(store.getAllowDuplicateReservation())
                .emailNotificationEnabled(store.getEmailNotificationEnabled())
                .imageAutoplayEnabled(!Boolean.FALSE.equals(store.getImageAutoplayEnabled()))
                .waitingIntakeMode(store.resolveWaitingIntakeMode().name())
                .waitingPaused(store.isWaitingPaused())
                .reservationEnabled(store.isReservationEnabled())
                .bookingType(store.resolveBookingType().name())
                .sessionTimes(store.getSessionTimeList().stream()
                        .map(t -> t.toString().substring(0, 5)).toList())
                .openDate(store.getOpenDate() != null ? store.getOpenDate().toString() : null)
                .closeDate(store.getCloseDate() != null ? store.getCloseDate().toString() : null)
                .closedDays(store.getClosedDayList())
                .closedDates(store.getClosedDateList().stream().map(java.time.LocalDate::toString).toList())
                .maxAdvanceBookingDays(store.getMaxAdvanceBookingDays())
                .bookingOpening(BookingOpeningResponse.of(store))
                .createdAt(store.getCreatedAt())
                .ownerId(store.getOwner() != null ? store.getOwner().getId() : null)
                .verifiedBusiness(MemberBadges.hasVisibleStoreVerification(store.getOwner(), store.isPersonalRegistration()))
                .status(store.getStatus() != null ? store.getStatus().name() : "ACTIVE")
                .suspendedUntil(store.getSuspendedUntil() != null ? store.getSuspendedUntil().toLocalDate().toString() : null)
                .suspendReason(store.getSuspendReason())
                .build();
    }
}
