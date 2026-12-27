import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import useReducedMotion from '../../../hooks/useReducedMotion';
import { bindStableViewportHeight } from '../../../utils/stableViewportHeight';
import { getSeasonEffect } from './seasonEffect';
import './seasonal-preview.css';

const Snowfall = lazy(() => import('./SnowfallPreview').catch(() => ({ default: () => null })));
const Particles = lazy(() => import('./SeasonParticles').catch(() => ({ default: () => null })));

function SeasonLayer({ season, index, snowField }) {
    const layer = useRef(null);
    const [nearby, setNearby] = useState(() => typeof IntersectionObserver !== 'function');
    useEffect(() => {
        if (typeof IntersectionObserver !== 'function') return undefined;
        const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
            rootMargin: '400px 0px',
        });
        observer.observe(layer.current);
        return () => observer.disconnect();
    }, []);

    return <div ref={layer} className="reserve-season-preview-paint" aria-hidden="true"
        style={{ '--season-phase': `${-index * 7}s` }}>
        {nearby && <Suspense fallback={null}>
            {season === 'snowfall' ? <Snowfall index={index} fieldRef={snowField} /> : <Particles season={season} />}
        </Suspense>}
    </div>;
}

SeasonLayer.propTypes = { season: PropTypes.string.isRequired, index: PropTypes.number.isRequired, snowField: PropTypes.object.isRequired };

export default function SeasonalPreview() {
    const host = useRef(null);
    const snowField = useRef(null);
    const reducedMotion = useReducedMotion();
    const [visible, setVisible] = useState(() => !document.hidden);
    const [layers, setLayers] = useState(1);
    const season = getSeasonEffect();
    const active = Boolean(season && visible && !reducedMotion);
    useLayoutEffect(() => {
        if (!active) return undefined;
        const container = host.current;
        const first = container.firstElementChild;
        const release = bindStableViewportHeight(container, '--season-viewport', 'lvh');
        // 본문에 붙인 한 화면 단위로 나눠 긴 페이지에서도 입자 밀도와 이동 거리를 유지해요.
        const measure = () => {
            const height = first.getBoundingClientRect().height;
            if (height > 0) setLayers(Math.max(1, Math.ceil(container.getBoundingClientRect().height / height)));
        };
        if (typeof ResizeObserver !== 'function') {
            measure();
            window.addEventListener('resize', measure);
            return () => {
                window.removeEventListener('resize', measure);
                release();
            };
        }
        const observer = new ResizeObserver(measure);
        observer.observe(container);
        observer.observe(first);
        return () => {
            observer.disconnect();
            release();
        };
    }, [active]);

    useEffect(() => {
        if (!season) return undefined;
        const update = () => setVisible(!document.hidden);
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
    }, [season]);
    if (!season) return null;

    return <div ref={host} className="reserve-season-preview" data-season-preview={season}>
        {active && Array.from({ length: layers }, (_, index) =>
            <SeasonLayer key={index} season={season} index={index} snowField={snowField} />)}
    </div>;
}
