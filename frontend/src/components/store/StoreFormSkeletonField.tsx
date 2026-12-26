import PropTypes from 'prop-types';
import { Typography } from 'antd';
import SkeletonText from '../common/SkeletonText';
import Bone from '../common/Bone';
import { colors, fontSize } from '../../styles/tokens';

const { Text } = Typography;
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const hintStyle = { fontSize: fontSize.xs, color: colors.text.tertiary };

// AntD Form.Item(vertical, large) 한 칸 — 라벨 상자 + 입력 자리 + 안내 문구. 크기는 store-form-layout.css 의 뼈대 규칙이 폭별로 정한다.
type FieldProps = {
    label: string;
    hint?: React.ReactNode;
    plainHint?: React.ReactNode;
    control?: 'input' | 'select' | 'textarea' | 'check' | 'upload' | 'switch';
    gap?: 'default' | 'tight' | 'none';
    style?: React.CSSProperties;
};

export default function Field({ label, hint, plainHint, control = 'input', gap = 'default', style }: FieldProps) {
    return (
        <div className={`reserve-store-form-skeleton-field reserve-store-form-skeleton-field--gap-${gap}`} data-label={label} style={style}>
            <div className="reserve-store-form-skeleton-label"><SkeletonText>{label}</SkeletonText></div>
            <div className={`reserve-store-form-skeleton-control reserve-store-form-skeleton-control--${control}`}>
                {control === 'check' ? WEEKDAYS.map(day => (
                    <span key={day} className="reserve-store-form-skeleton-check"><Bone width={16} height={16} borderRadius={4} /><Bone width={14} height={14} /></span>
                )) : <Bone width={control === 'upload' ? 102 : '100%'} height="100%" borderRadius="var(--reserve-store-form-skeleton-radius)" />}
            </div>
            {hint && <div className="reserve-store-form-skeleton-help"><Text style={hintStyle}><SkeletonText>{hint}</SkeletonText></Text></div>}
            {plainHint && <div className="reserve-store-form-skeleton-help reserve-store-form-skeleton-help--plain"><SkeletonText>{plainHint}</SkeletonText></div>}
        </div>
    );
}
Field.propTypes = {
    label: PropTypes.string.isRequired,
    hint: PropTypes.node,
    plainHint: PropTypes.node,
    control: PropTypes.oneOf(['input', 'select', 'textarea', 'check', 'upload', 'switch']),
    gap: PropTypes.oneOf(['default', 'tight', 'none']),
    style: PropTypes.object,
};
