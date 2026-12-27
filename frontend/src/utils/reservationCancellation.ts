import type { CancellationResult } from '../services/reservationService';

export default function reservationCancellationMessage(result?: CancellationResult | null) {
    switch (result?.paymentOutcome) {
        case 'REFUND_PENDING': return '예약이 취소됐어요. 환불을 진행 중이에요.';
        case 'REFUNDED': return '예약이 취소됐어요. 환불이 처리됐어요.';
        case 'UNCONFIRMED': return '예약이 취소됐어요. 결제 여부는 아직 확인되지 않았어요.';
        case 'REVIEW_REQUIRED': return '예약이 취소됐어요. 결제·환불 내역은 확인이 필요해요.';
        default: return '예약이 취소됐어요.';
    }
}
