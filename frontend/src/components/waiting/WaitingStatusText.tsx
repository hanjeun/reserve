import type { WaitingEntry } from '../../services/waitingService';
import { colors } from '../../styles/tokens';
import { ReservationStatusText } from '../reservation/ReservationStatusBadge';
import { WAITING_ENTRY_LABELS } from './waitingDirectoryFilters';

const STATUS_COLORS = {
    WAITING: colors.warning.main, CALLED: colors.primary.main,
    SEATED: colors.success.main, CANCELLED: colors.text.tertiary,
};

export default function WaitingStatusText({ status }: { status: WaitingEntry['status'] }) {
    return <ReservationStatusText color={STATUS_COLORS[status] ?? colors.text.tertiary}>
        {WAITING_ENTRY_LABELS[status] ?? '상태 확인'}
    </ReservationStatusText>;
}
