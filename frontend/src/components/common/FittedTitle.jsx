import { useLayoutEffect, useRef } from 'react';
import PropTypes from 'prop-types';

/** @param {{ children: string, badge?: import('react').ReactNode }} props */
export default function FittedTitle({ children, badge }) {
    const titleRef = useRef(null);
    const hasBadge = Boolean(badge);

    useLayoutEffect(() => {
        const title = titleRef.current;
        const { defaultView: view, fonts } = title.ownerDocument;
        let width = 0;
        const measure = () => {
            width = title.clientWidth;
            if (!width) return;
            title.removeAttribute('data-title-compact');
            title.setAttribute('data-title-measuring', '');
            const lineHeight = parseFloat(view.getComputedStyle(title).lineHeight);
            const compact = title.scrollHeight > lineHeight * 2 + 1;
            title.removeAttribute('data-title-measuring');
            title.toggleAttribute('data-title-compact', compact);
        };
        const resize = () => { if (title.clientWidth !== width) measure(); };
        const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(resize) : null;
        observer?.observe(title);
        if (!observer) view.addEventListener('resize', resize);
        fonts?.addEventListener?.('loadingdone', measure);
        measure();
        return () => {
            observer?.disconnect();
            if (!observer) view.removeEventListener('resize', resize);
            fonts?.removeEventListener?.('loadingdone', measure);
        };
    }, [children, hasBadge]);

    const title = <span ref={titleRef} className="reserve-fitted-title">{children}</span>;
    return badge ? <span className="reserve-fitted-title-with-badge">{title}{badge}</span> : title;
}

FittedTitle.propTypes = { children: PropTypes.string.isRequired, badge: PropTypes.node };
