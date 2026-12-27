import { BOOKING_TYPE_HINTS } from '../../constants';

// 가게 폼 로딩 뼈대(StoreFormSkeleton)가 크기·줄바꿈을 유지하며 가리는 고정 문구(라벨 밑 안내·토글 설명).
// 주의: StoreBasicInfo·StoreImages·StoreFormActions 의 문구와 같아야 한다 — StoreFormSkeleton.test 가 원문 포함 여부를 검사한다.
export const STORE_FORM_SKELETON_HINTS = Object.freeze({
    bookingType: BOOKING_TYPE_HINTS.SLOT,
    breakTimes: '브레이크 없으면 비워두세요',
    capacity: '한 시간대 인원 합계, 비워두면 무제한',
    deposit: '0원이면 예약금 없음',
    nearby: '내 가게가 이 거리 이내면 "우리동네" 배지가 붙어요',
    waitingIntake: '현장 QR은 사업자 패널에서 보여줄 수 있어요. 접수를 꺼도 이미 대기 중인 팀은 유지돼요.',
    closedDays: '선택한 요일은 예약을 받지 않아요. 안 고르면 연중무휴예요',
    period: '팝업스토어처럼 기간이 정해진 경우에만. 비워두면 계속 운영해요 (종료일 당일까지 예약 가능)',
    closedDates: '명절·개인 사정 등 특정 날짜만 쉴 때. 지난 날짜는 저장 시 자동으로 정리돼요',
    advance: '오늘부터 며칠 뒤까지 받을지. 비워두면 제한 없음 (최대 365일)',
    mainImage: '가게 카드와 문의 채팅 사진에 함께 적용돼요.',
    detailImages: '누르면 확대하고, 끌면 순서를 바꿔요. 휴대폰에서는 길게 눌러 끌고, 휴지통에 놓으면 삭제돼요.',
    detailImageLimits: 'JPG · PNG · WEBP · GIF / 대표 이미지와 합쳐 최대 ',
    imageAutoplay: '끄면 가게 상세에서 직접 넘겨요.',
});
export const STORE_FORM_SKELETON_TOGGLES = Object.freeze([
    ['reservationEnabled', '예약 접수', '끄면 새로운 예약을 받지 않아요. 기존 예약은 유지돼요'],
    ['autoApprovalEnabled', '예약 자동 승인', 'ON 시 예약 요청이 즉시 확정돼요'],
    ['allowLatePayment', '나중 결제 허용', '예약 후 결제 가능 · 미결제 자동 취소 없음'],
    ['allowDuplicateReservation', '중복 예약 허용', 'OFF 시 한 손님은 같은 날 1건만 (한 건에 여러 명은 가능)'],
    ['emailNotificationEnabled', '예약 알림 메일', '새 예약 접수 시 이메일로 알림 받기'],
]);
