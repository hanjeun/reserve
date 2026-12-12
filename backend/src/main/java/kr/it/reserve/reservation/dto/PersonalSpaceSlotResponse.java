package kr.it.reserve.reservation.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

/** 공간 운영자에게 예약자나 개별 예약을 식별할 수 없는 시간대 합계만 제공한다. */
public record PersonalSpaceSlotResponse(
        String time, long reservationCount, long guestCount,
        @JsonInclude(JsonInclude.Include.ALWAYS) Integer remainingCapacity, boolean available) {}
