import React, { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { colors, radius, shadows, fontSize, fontWeight, withAlpha } from '../../styles/tokens';
import useMediaStripDrag from '../../hooks/useMediaStripDrag';
import Bone from './Bone';
import SkeletonText from './SkeletonText';

// 선택 글꼴과 쉼표에 따라 같은 자릿수도 폭이 달라 실제 너비로 맞춰요.
const StatAmount = ({ value, label }) => {
    const number = useRef(null);
    const [overflow, setOverflow] = useState(false);
    const drag = useMediaStripDrag(':scope > span');

    useLayoutEffect(() => {
        const text = number.current;
        const viewport = text.parentElement;
        const row = viewport.parentElement;
        viewport.scrollLeft = 0;
        const fit = () => {
            const available = row.clientWidth;
            if (!available) return;
            viewport.style.fontSize = `${styles.value.fontSize}px`;
            const natural = text.offsetWidth;
            if (natural > available) {
                viewport.style.fontSize = `${Math.max(18, Math.floor(styles.value.fontSize * (available - 1) / natural))}px`;
            }
            setOverflow(viewport.scrollWidth > viewport.clientWidth);
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return;
        // 텍스트 크기가 바뀌어도 같은 관찰 주기 안에서 다시 배치하지 않아요.
        let frame;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(fit);
        });
        observer.observe(row);
        observer.observe(text);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [value]);

    return (
        <span className="reserve-stat-amount" {...(overflow ? drag : {})}
            role={overflow ? 'group' : undefined} aria-label={overflow ? label : undefined}
            tabIndex={overflow ? 0 : undefined}
            style={{ ...styles.value, maxWidth: '100%', overflowX: 'auto', scrollbarWidth: 'none',
                overscrollBehaviorX: 'contain', cursor: overflow ? 'grab' : undefined, userSelect: overflow ? 'none' : undefined }}>
            <span ref={number} style={{ display: 'block', width: 'max-content' }}>{value}</span>
        </span>
    );
};

StatAmount.propTypes = {
    label: PropTypes.string.isRequired,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
};

/**
 * @param {{
 *   icon: import('react').ReactNode, label: string, value?: string | number,
 *   suffix?: string, trend?: number, loading?: boolean, className?: string, amount?: boolean
 * }} props
 */
const StatCard = ({ icon, label, value, suffix, trend, loading = false, className, amount = false }) => (
    <div className={className} style={styles.card}>
        <div style={styles.iconBadge}>
            {loading ? <Bone width={20} height={20} /> : icon}
        </div>
        <div style={{ minWidth: 0 }}>
            <span style={styles.label}><SkeletonText loading={loading}>{label}</SkeletonText></span>
            {loading ? (
                <Bone width={64} height={26} style={{ marginTop: 4 }} />
            ) : (
                <div style={styles.valueRow}>
                    {amount ? <StatAmount value={value} label={label} /> : <span style={styles.value}>{value}</span>}
                    {suffix && <span style={styles.suffix}>{suffix}</span>}
                </div>
            )}
            {trend != null && !loading && (
                <div style={{
                    ...styles.trendPill,
                    background: withAlpha(trend >= 0 ? colors.success.main : colors.error.main),
                    color: trend >= 0 ? colors.success.main : colors.error.main,
                }}>
                    {trend >= 0 ? '▲' : '▼'} {Math.abs(trend)}%
                </div>
            )}
        </div>
    </div>
);

const styles = {
    card: {
        background: colors.background.paper,
        border: `1px solid ${colors.border.light}`,
        borderRadius: radius['2xl'],
        boxShadow: shadows.card,
        padding: '20px 22px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        minWidth: 0,
        height: '100%',
        boxSizing: 'border-box',
    },
    /*
     * 아이콘은 수치보다 강조하지 않는다.
     */
    iconBadge: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 20,
        height: 20,
        fontSize: 20,
        color: colors.text.primary,
        flexShrink: 0,
    },
    label: {
        fontSize: fontSize.xs,
        color: colors.text.tertiary,
        display: 'block',
        marginBottom: 4,
    },
    // 수치는 한 줄에 유지하고 자리가 부족하면 단위와 설명만 다음 줄로 내려요.
    valueRow: { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' },
    value: { fontSize: 28, fontWeight: fontWeight.extrabold, color: colors.text.primary, lineHeight: 1.2, whiteSpace: 'nowrap', flexShrink: 0 },
    suffix: { fontSize: fontSize.xs, color: colors.text.tertiary, minWidth: 0 },
    trendPill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        marginTop: 2,
        padding: '2px 8px',
        borderRadius: radius.pill,
        fontSize: fontSize.xs,
        fontWeight: fontWeight.semibold,
        width: 'fit-content',
    },
};

StatCard.propTypes = {
    icon: PropTypes.node.isRequired,
    label: PropTypes.string.isRequired,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    amount: PropTypes.bool,
    suffix: PropTypes.string,
    trend: PropTypes.number,
    className: PropTypes.string,
    loading: PropTypes.bool,
};

export default StatCard;
