import { Checkbox } from 'antd';
import FieldRequirement from '../../components/common/FieldRequirement';
import TextLink from '../../components/common/TextLink';
import { agreement as A } from '../../styles/tokens';

interface Agreements {
    terms: boolean;
    privacy: boolean;
    marketing: boolean;
}

interface Props {
    value: Agreements;
    onChange: (value: Agreements) => void;
    social?: boolean;
    disabled: boolean;
    error?: string;
}

export default function SignupAgreements({ value, onChange, social = false, disabled, error }: Props) {
    const rows = [
        { key: 'terms', label: '서비스 이용약관', path: '/terms' },
        { key: 'privacy', label: '개인정보 처리방침', path: '/privacy' },
        { key: 'marketing', label: social ? '이메일 마케팅 수신 동의' : '이메일 마케팅 수신', path: '/privacy#marketing' },
    ] as const;
    const all = rows.every(({ key }) => value[key]);
    return <div style={A.section}>
        {!social && <div style={A.divider} />}
        <Checkbox name="allAgreements" checked={all} disabled={disabled}
            style={{ ...A.allRow, userSelect: 'none', gap: 2 }}
            onChange={({ target: { checked } }) => onChange({ terms: checked, privacy: checked, marketing: checked })}>
            <span style={A.allText}>{social ? 'RESERVE 서비스 이용에 모두 동의해요' : '전체 동의하기'}</span>
        </Checkbox>
        {social && <div style={A.divider} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: social ? 12 : 8 }}>
            {rows.map(({ key, label, path }) => (
                <div key={key} style={A.itemRow}>
                    <Checkbox name={key} disabled={disabled} checked={value[key]}
                        style={{ ...A.itemLeft, userSelect: 'none', gap: 2 }}
                        onChange={event => onChange({ ...value, [key]: event.target.checked })}>
                        <span style={A.itemText}>
                            <FieldRequirement required={key !== 'marketing'} /> {label}
                        </span>
                    </Checkbox>
                    <TextLink to={path} style={A.viewLink} aria-label={`${label} 보기`}>보기</TextLink>
                </div>
            ))}
        </div>
        {error && <span className="reserve-field-error" role="alert">{error}</span>}
    </div>;
}
