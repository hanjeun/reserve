package kr.it.reserve.store.dto;

import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;

@Getter
@Setter
@NoArgsConstructor
public class StoreCreateRequest {
    
    private String name;
    private Boolean reservationEnabled = true;
    private String description;
    private String address;
    private String zipCode;
    private String addressDetail;
    private Double latitude;
    private Double longitude;
    private String phone;
    private String category;
    private String serviceDomain;
    
    // 키워드 리스트
    private List<String> keywords = new ArrayList<>();
    
    // 영업 시간 - 초(ss) 없이 "HH:mm" 형식으로 받기
    @DateTimeFormat(pattern = "HH:mm")
    private LocalTime openTime;

    @DateTimeFormat(pattern = "HH:mm")
    private LocalTime closeTime;

    // 브레이크 타임 (선택, null = 없음)
    @DateTimeFormat(pattern = "HH:mm")
    private LocalTime breakStartTime;

    @DateTimeFormat(pattern = "HH:mm")
    private LocalTime breakEndTime;

    // 메인 이미지 파일
    private MultipartFile mainImage;
    private Boolean squareListImage;
    
    // 상세 이미지 파일들
    private List<MultipartFile> detailImages = new ArrayList<>();
    
    // 노쇼 방지금 (0원이면 무료)
    private Integer noShowDeposit = 0;
    
    // 환불 정책
    // 전액 환불 가능 일수 (예약일 N일 전까지 전액 환불)
    private Integer fullRefundDays = 3;
    
    // 부분 환불 가능 일수 (예약일 N일 전까지 부분 환불)
    private Integer partialRefundDays = 1;
    
    // 부분 환불 비율 (퍼센트, 예: 50 = 50%)
    private Integer partialRefundRate = 50;

    // 예약 슬롯 정책
    // 빈 문자열("") 허용: 빈 문자열 = 무제한(null), 숫자 = 제한 인원
    private String maxCapacityPerSlotRaw;

    // 자동 승인 여부 (기본 false)
    private Boolean autoApprovalEnabled = false;
    private Boolean autoCompletionEnabled = false;
    private Integer serviceDurationMinutes = 60;

    // 예약 가능 마감 시간
    private Integer bookingDeadlineHours;

    // 결제 대기 만료 시간 (기본 30분)
    private Integer paymentTimeoutMinutes = 30;

    // 예약 단위 시간 (분, 기본 30분)
    private Integer reservationSlotMinutes = 30;

    // "우리동네" 배지 표시 기준 거리(km, 기본 3km) - 1~10 범위로 제한(StoreService 검증)
    private Integer nearbyRadiusKm = 3;

    // 나중 결제 허용 (기본 false)
    private Boolean allowLatePayment = false;

    // 중복 예약 허용 (기본 false - 1인 1일 1예약 제한)
    private Boolean allowDuplicateReservation = false;

    // 이메일 알림 수신 여부 (기본 true)
    private Boolean emailNotificationEnabled = true;

    private Boolean imageAutoplayEnabled = true;

    private String waitingIntakeMode;

    /**
     * 정기 휴무 요일 — ISO 요일 번호 목록 (월=1 … 일=7). 빈 목록·null = 연중무휴.
     * 폼이 multipart 라 문자열 CSV 로도 올 수 있어 서비스에서 정규화한다.
     */
    private List<Integer> closedDays;

    /** 임시 휴무일은 ISO 날짜 목록이며 지난 날짜는 저장 시 제외한다. */
    private List<String> closedDates;

    /**
     * 예약 방식 — {@code SLOT} · {@code SESSION} · {@code DAY}. null·빈 값·모르는 값 = SLOT(기존 동작).
     *
     * <p>enum 이 아니라 String 인 이유는 {@code openDate} 와 같다(multipart 바인딩).
     * 모르는 값을 400 으로 거절하지 않고 SLOT 으로 흡수하는 것도 의도다 —
     * 옛 클라이언트가 이 필드를 안 보내거나 엉뚱한 값을 보내도 가게가 잠기면 안 된다.
     */
    private String bookingType;

    /** SESSION 전용 회차 시각 목록("11:00"). SLOT·DAY 에서는 무시된다. */
    private List<String> sessionTimes;

    /** 잘못된 날짜도 공통 오류 형식으로 처리하기 위해 문자열로 받아 직접 파싱한다. 빈 값은 시작일 제한이 없음을 뜻한다. */
    private String openDate;

    /** 운영 종료일 — 당일까지 영업. null·빈 값 = 무기한. */
    private String closeDate;

    /** 오늘부터 며칠 뒤까지 예약을 받을지. null·0 이하 = 제한 없음. */
    private Integer maxAdvanceBookingDays;

    private Boolean bookingOpeningScheduled;
    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
    private LocalDateTime bookingOpensAt;
    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
    private LocalDate bookingOpeningFrom;
    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
    private LocalDate bookingOpeningTo;

    public Integer getMaxCapacityPerSlot() {
        if (maxCapacityPerSlotRaw == null || maxCapacityPerSlotRaw.isBlank()) return null;
        try { return Integer.parseInt(maxCapacityPerSlotRaw.trim()); }
        catch (NumberFormatException e) { return null; }
    }

    public void setMaxCapacityPerSlot(String value) {
        this.maxCapacityPerSlotRaw = value;
    }
}
