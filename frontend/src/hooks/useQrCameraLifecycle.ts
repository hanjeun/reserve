import { useCallback, useRef } from 'react';
import type { Html5Qrcode } from 'html5-qrcode';

/** 시작 완료가 화면 닫힘보다 늦어도 스캐너는 한 번만 중지한다. */
export default function useQrCameraLifecycle() {
    const starts = useRef(new WeakMap<Html5Qrcode, Promise<null>>());
    const stops = useRef(new WeakMap<Html5Qrcode, Promise<void>>());
    const trackStartup = useCallback((scanner: Html5Qrcode, startup: Promise<null>) => { starts.current.set(scanner, startup); }, []);
    const stopCamera = useCallback((scanner: Html5Qrcode | null) => {
        if (!scanner) return Promise.resolve();
        const existing = stops.current.get(scanner);
        if (existing) return existing;
        const stop = Promise.resolve(starts.current.get(scanner)).catch(() => {}).then(() => scanner.stop()).catch(() => {});
        stops.current.set(scanner, stop);
        return stop;
    }, []);
    return { stopCamera, trackStartup };
}
