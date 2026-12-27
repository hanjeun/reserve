import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { subscribeRequestDelay } from '../../api/requestDelay';
import useMessage from '../../hooks/useMessage';

const loaders = '.reserve-skeleton-block:not(.reserve-skeleton-block--local), [aria-busy="true"]:not(img)';
const visible = (selector: string) => Array.from(document.querySelectorAll(selector))
    .some(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);

export default function RequestDelayNotice() {
    const { key } = useLocation();
    const { message } = useMessage();
    useLayoutEffect(() => subscribeRequestDelay((text, requireLoader) => {
        if (document.hidden || visible('.reserve-admission-note') || (requireLoader && !visible(loaders))) return;
        return message.info({
            key: 'reserve-request-delay', duration: 2.5,
            content: <span style={{ whiteSpace: 'nowrap' }}>{text}</span>,
        });
    }), [key, message]);
    return null;
}
