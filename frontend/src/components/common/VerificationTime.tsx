import { colors } from '../../styles/tokens';

type Props = { text: string; warning: boolean; announce?: boolean };

export default function VerificationTime({ text, warning, announce = false }: Props) {
    return <span role={announce ? 'status' : undefined}
        style={{ color: warning ? colors.error.main : colors.text.tertiary, fontSize: 12 }}>{text}</span>;
}
