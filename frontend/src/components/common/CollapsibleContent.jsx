import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import useExitAnimation from '../../hooks/useExitAnimation';
import useReducedMotion from '../../hooks/useReducedMotion';

/**
 * @param {import('react').HTMLAttributes<HTMLDivElement> & {
 *   open: boolean, bodyClassName?: string, retainHeight?: boolean, animateOnMount?: boolean, keepMounted?: boolean
 * }} props
 */
export default function CollapsibleContent({ open, id, bodyClassName, retainHeight = false, animateOnMount = true, keepMounted = false, children, ...rest }) {
    const reduced = useReducedMotion();
    const { shouldRender } = useExitAnimation(open, reduced ? 0 : 200, !reduced);
    const visible = open || !reduced && shouldRender;
    const [hasClosed, setHasClosed] = useState(!open);
    if (!animateOnMount && !open && !hasClosed) setHasClosed(true);
    const container = useRef(null);
    const body = useRef(null);
    useLayoutEffect(() => {
        if (!open || !retainHeight || reduced) return undefined;
        const node = body.current;
        const outer = container.current;
        const measure = () => outer.style.setProperty('--reserve-collapse-height', `${node.offsetHeight}px`);
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(node);
        return () => observer?.disconnect();
    }, [open, retainHeight, reduced]);
    // 입력 폼은 접힌 동안에도 같은 필드 등록과 검증 상태를 유지한다.
    if (!visible && !id && !keepMounted) return null;
    return <div {...rest} ref={container} id={id} className="reserve-collapse-motion" hidden={!visible}
        data-closing={!open || undefined} data-enter-motion={animateOnMount || hasClosed ? undefined : 'none'} inert={!open || undefined}>
        {(visible || keepMounted) && <div className="reserve-collapse-clip"><div ref={body} className={bodyClassName}>{children}</div></div>}
    </div>;
}
CollapsibleContent.propTypes = { open: PropTypes.bool.isRequired, id: PropTypes.string,
    bodyClassName: PropTypes.string, retainHeight: PropTypes.bool, animateOnMount: PropTypes.bool, keepMounted: PropTypes.bool, children: PropTypes.node };
