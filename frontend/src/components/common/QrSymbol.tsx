import { useState } from 'react';
import PropTypes from 'prop-types';
import { QRCodeSVG } from 'qrcode.react';
import UnderlinedTextButton from './UnderlinedTextButton';

const QR_CONTRAST_KEY = 'reserve-qr-light';

type QrSymbolProps = {
    value: string;
    size: number;
    title: string;
    placeholder?: React.ReactNode;
};

export default function QrSymbol({ value, size, title, placeholder }: QrSymbolProps) {
    const [useLight, setUseLight] = useState(() => {
        try { return localStorage.getItem(QR_CONTRAST_KEY) === '1'; }
        catch { return false; }
    });
    const toggleContrast = () => {
        const next = !useLight;
        setUseLight(next);
        try { localStorage.setItem(QR_CONTRAST_KEY, next ? '1' : '0'); }
        catch { /* 저장이 막힌 환경에서도 열린 QR은 전환한다. */ }
    };
    return <div className="reserve-qr-symbol" data-qr-light={useLight || undefined} data-qr-pending={Boolean(placeholder) || undefined}>
        {placeholder
            ? <div className="reserve-qr-symbol-placeholder" style={{ width: size }}>{placeholder}</div>
            : <QRCodeSVG value={value} size={size} level="M" marginSize={4}
                bgColor="var(--reserve-qr-paper)" fgColor="var(--reserve-qr-ink)" title={title} />}
        <UnderlinedTextButton className="reserve-qr-colors" disabled={Boolean(placeholder)} onClick={toggleContrast}>
            {useLight ? '테마 색으로 보기' : '밝은 QR로 보기'}
        </UnderlinedTextButton>
    </div>;
}

QrSymbol.propTypes = {
    value: PropTypes.string.isRequired, size: PropTypes.number.isRequired, title: PropTypes.string.isRequired, placeholder: PropTypes.node,
};
