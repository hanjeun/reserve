import Button from '../common/Button';
import { DeleteOutlined } from '../common/icons';
import { colors } from '../../styles/tokens';

type Props = { onClick: () => void; disabled?: boolean; loading?: boolean; className?: string };

export default function ReservationHistoryDeleteButton({ onClick, disabled, loading, className }: Props) {
    return <Button variant="ghost-sm" size="sm" disabled={disabled} icon={<DeleteOutlined aria-hidden="true" />} loading={loading} className={className}
        onClick={event => { event.stopPropagation(); onClick(); }} style={{ color: colors.text.tertiary }}>
        삭제
    </Button>;
}
