import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import useMessage from './useMessage';

const FEEDBACK_MS = 1600;
const NOTICE = 'clipboard-copy';

function copyFromSelection(text: string) {
    if (typeof document === 'undefined' || !document.body || !document.execCommand) return false;
    const previous = document.activeElement;
    const textarea = document.createElement('textarea');
    textarea.setAttribute('data-sentry-block', '');
    textarea.value = text;
    textarea.readOnly = true;
    textarea.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    try {
        document.body.appendChild(textarea);
        textarea.select();
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        textarea.value = '';
        textarea.remove();
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    }
}

export default function useCopyFeedback(text?: string | null, { allowSelection = false } = {}) {
    const { message } = useMessage();
    // 본문이나 복구코드를 복사 완료 상태·알림 키에 보관하지 않는다.
    const target = useMemo(() => ({ text, id: Symbol() }), [text]);
    const [completed, setCompleted] = useState<symbol>();
    const pending = useRef<symbol | null>(null);
    const timer = useRef<number | undefined>(undefined);

    useLayoutEffect(() => () => {
        pending.current = null;
        window.clearTimeout(timer.current);
    }, [target]);

    const copy = async () => {
        if (!target.text || pending.current) return;
        pending.current = target.id;
        let success = false;
        try {
            await navigator.clipboard.writeText(target.text);
            success = true;
        } catch {
            // 메일 원문은 임시 입력 칸에 넣지 않는다.
            if (allowSelection && pending.current === target.id) success = copyFromSelection(target.text);
        }
        if (pending.current !== target.id) return;
        pending.current = null;
        window.clearTimeout(timer.current);
        if (!success) {
            setCompleted(undefined);
            message?.error?.({ key: NOTICE, content: '복사하지 못했어요. 브라우저의 클립보드 권한을 확인해 주세요.' });
            return;
        }
        setCompleted(target.id);
        timer.current = window.setTimeout(() => setCompleted(undefined), FEEDBACK_MS);
        message?.success?.({ key: NOTICE, content: '복사했어요.' });
    };

    return { copied: completed === target.id, copy, hasNotice: typeof message?.success === 'function' };
}
