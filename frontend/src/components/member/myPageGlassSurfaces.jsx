import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import PropTypes from 'prop-types';
import useReducedMotion from '../../hooks/useReducedMotion';
import { GlassCard } from '../../vendor/liquid-glass/v3.1/glass-card';
import { GlassLens } from '../../vendor/liquid-glass/v3.1/glass-lens';

// 넓은 면의 바탕과 글자는 브라우저가 그리고 가장자리 굴절·반사만 원본 엔진이 그린다.
const cardOptics = { light: 0.85, cursorLight: false, reflection: 1.2, inner: 0.24, caustic: 0.12, borderAlpha: 0, outlineAlpha: 0 };

// 공식 GlassDialog의 표면 값만 사용하고 모달의 입력·포커스·닫힘은 AntD가 맡는다.
const dialogOptics = {
    ...cardOptics,
    frostMix: 0.89, frostEdge: 1.15, bendDepth: 0.7, bendCurve: 12,
    dark: { tintColor: '#000000' },
};

function attachCardFace(face) {
    const container = face?.parentElement;
    if (!container || container.hasAttribute('data-glass-skip')) return undefined;
    // 유리 뒤의 그림에 같은 카드의 글자와 입력값이 한 번 더 그려지지 않게 한다.
    container.setAttribute('data-glass-skip', '');
    return () => container.removeAttribute('data-glass-skip');
}

export function CardFace({ dialog = false, clear = false }) {
    const reducedMotion = useReducedMotion();
    if (reducedMotion) return null;
    // 설정 판은 페이지와 함께 스크롤한다. 실제 배경 굴절은 위에 뜨는 면에서만 사용한다.
    const material = dialog || clear ? 'clear' : 'tinted';
    return <GlassCard ref={attachCardFace} aria-hidden="true" material={material}
        className={`reserve-glass-beta-control reserve-glass-beta-pane reserve-glass-beta-pane--${material} rounded-[inherit]`}
        tint={dialog ? 0.6 : 0.74} blur={dialog ? 10.25 : 3} optics={dialog ? dialogOptics : cardOptics}>
        <span className="reserve-glass-beta-glint" />
    </GlassCard>;
}
CardFace.propTypes = { dialog: PropTypes.bool, clear: PropTypes.bool };

export function DialogFace() {
    const [container, setContainer] = useState(null);
    const anchor = useCallback(node => setContainer(node?.closest('.ant-modal-container') ?? null), []);
    return <><span hidden aria-hidden="true" ref={anchor} />{container && createPortal(<CardFace dialog />, container)}</>;
}

function EditTabLens({ value }) {
    const reducedMotion = useReducedMotion();
    const [list, setList] = useState(null);
    const [fits, setFits] = useState(false);
    const anchor = useCallback(node => setList(node?.closest('.ant-tabs-nav-list') ?? null), []);
    useEffect(() => {
        if (!list) return undefined;
        const wrap = list.closest('.ant-tabs-nav-wrap');
        if (!wrap || typeof ResizeObserver === 'undefined') return undefined;
        list.setAttribute('data-glass-host', '');
        // 넘치는 탭에서는 가로 드래그를 AntD의 원래 탐색에 맡긴다.
        const observer = new ResizeObserver(() => setFits(list.scrollWidth <= wrap.clientWidth + 1));
        observer.observe(wrap);
        observer.observe(list);
        return () => {
            observer.disconnect();
            list.removeAttribute('data-glass-host');
        };
    }, [list]);
    return <><span hidden aria-hidden="true" className="reserve-glass-beta-tab-anchor" ref={anchor} />
        {list && fits && !reducedMotion && createPortal(<GlassLens value={value} />, list)}</>;
}
EditTabLens.propTypes = { value: PropTypes.string.isRequired };

export function TabLabel({ first, active, value, children }) {
    return <>
        {value === active && <span data-glass-highlight="" aria-hidden="true" />}
        {children}
        {first && <EditTabLens value={active} />}
    </>;
}
TabLabel.propTypes = { first: PropTypes.bool, active: PropTypes.string.isRequired, value: PropTypes.string.isRequired, children: PropTypes.node };
