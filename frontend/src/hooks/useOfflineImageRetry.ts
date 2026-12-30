import { useEffect, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';

export default function useOfflineImageRetry(source: string | null) {
    const [resetting, setResetting] = useState<string | null>(null);
    const pending = useRef<AbortController | null>(null);

    useEffect(() => () => {
        pending.current?.abort();
        pending.current = null;
    }, [source]);

    // AntD는 실패한 src가 같으면 다시 읽지 않아 한 프레임만 출처를 비워요.
    useEffect(() => {
        if (!resetting) return;
        const frame = requestAnimationFrame(() => setResetting(null));
        return () => cancelAnimationFrame(frame);
    }, [resetting]);

    function retryWhenOnline(event: SyntheticEvent<HTMLImageElement>) {
        const image = event.currentTarget;
        const page = image.ownerDocument;
        const view = page.defaultView;
        if (!source || !view || view.navigator.onLine !== false || pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        const retry = () => {
            if (!view.navigator.onLine || page.visibilityState === 'hidden') return;
            controller.abort();
            pending.current = null;
            if (image.isConnected && !image.naturalWidth) setResetting(source);
        };
        view.addEventListener('online', retry, { signal: controller.signal });
        page.addEventListener('visibilitychange', retry, { signal: controller.signal });
    }

    return { resetting: !!source && resetting === source, retryWhenOnline };
}
