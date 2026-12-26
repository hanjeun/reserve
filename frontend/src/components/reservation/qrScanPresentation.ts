import type reservationService from '../../services/reservationService';
import type waitingService from '../../services/waitingService';

type WaitingCheckIn = Awaited<ReturnType<typeof waitingService.checkInByQr>>;
type ReservationCheckIn = Awaited<ReturnType<typeof reservationService.checkInByQr>>;
export type CheckInResponse =
    | { kind: 'waiting'; response: WaitingCheckIn }
    | { kind: 'reservation'; response: ReservationCheckIn };
type ConfirmedScan =
    | { kind: 'waiting'; state: 'success' | 'duplicate'; data: WaitingCheckIn['entry'] }
    | { kind: 'reservation'; state: 'success' | 'duplicate'; data: ReservationCheckIn['reservation'] };
export type ScanResult =
    | { kind: CheckInResponse['kind']; state: 'checking'; data?: never }
    | { kind: CheckInResponse['kind']; state: 'error'; error: unknown; data?: never }
    | ConfirmedScan;

export function confirmedScan(result: CheckInResponse): ConfirmedScan {
    const state = result.response.alreadyCheckedIn ? 'duplicate' : 'success';
    return result.kind === 'waiting' ? { kind: result.kind, state, data: result.response.entry }
        : { kind: result.kind, state, data: result.response.reservation };
}

export function isObsoleteScan(error: unknown) {
    return !!error && typeof error === 'object' && ('isStaleSession' in error && !!error.isStaleSession
        || 'isSessionExpired' in error && !!error.isSessionExpired);
}

export function scanErrorMessage(error: unknown) {
    return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : undefined;
}

export function qrScanErrorPresentation(error: unknown) {
    const message = typeof error === 'string' ? error : scanErrorMessage(error);
    const status = error && typeof error === 'object' && 'status' in error ? error.status : null;
    if (status === 429) return { icon: 'rate-limited', title: '잠시 후 다시 스캔해주세요.', message };
    if (Number(status) >= 500) return { icon: 'server-unavailable', title: '체크인을 확인하지 못했어요.', message };
    if (/인터넷|연결이 끊|Network/i.test(message || '')) return { icon: 'network-offline', title: '연결을 확인해주세요.', message };
    if (/서버에 연결|응답이 너무 늦/.test(message || '')) return { icon: 'server-unavailable', title: '체크인을 확인하지 못했어요.', message };
    // 웨이팅 토큰의 무효·만료 응답은 같으므로 임의로 만료 원인을 단정하지 않는다.
    if (/만료된 QR/.test(message || '')) return { icon: 'qr-expired', title: 'QR 유효 시간이 지났어요.', message };
    return { icon: 'qr-invalid', title: '체크인을 진행할 수 없어요.', message: message || 'QR을 확인하고 다시 시도해주세요.' };
}
