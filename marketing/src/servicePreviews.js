import { isAndroidPhone } from '../../frontend/src/utils/previewDevice';

const PREVIEW_TIMEOUT_MS = 8000;
const SCROLL_SETTLE_MS = 100;
const PAINT_WINDOW_MS = 350;
const PAINT_INTERRUPTS = ['scroll', 'wheel', 'touchstart', 'pointerdown', 'keydown', 'resize', 'pagehide', 'visibilitychange'];

export function installServicePreviews(document, setEditing) {
    const view = document.defaultView;
    const frames = [...document.querySelectorAll('iframe[data-service-preview]')];
    const visible = new Map(), progress = new Map(), sent = new Map(), activity = new Map();
    const timers = new Map();
    let scrollTimer, touching = false;
    let prefetched, cancelPaint;
    const screens = frames.map(frame => frame.closest('.marketing-phone-screen')).filter(Boolean);
    if (isAndroidPhone(view.navigator)) {
        for (const screen of screens) {
            const phone = screen.closest('.marketing-phone');
            const shell = phone?.querySelector('.marketing-phone-hardware');
            if (!shell) continue;
            phone.dataset.galaxy = 'true';
            shell.src = '/marketing-images/device/galaxy-s26-ultra.png';
        }
    }
    const sizes = new Map();
    const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)');
    const resizeScreen = (screen, width, height) => {
        const scale = Math.min(width / 402, height / 874);
        const previous = sizes.get(screen);
        if (!(scale > 0) || (scale === previous?.scale && previous.width === view.innerWidth)) return;
        previous?.animation?.cancel();
        const next = { scale, width: view.innerWidth };
        sizes.set(screen, next);
        screen.style.setProperty('--phone-scale', String(scale));
        if (!previous) screen.dataset.sizeReady = 'true';

        // 바 높이가 한 번에 바뀔 때만 겉 프레임과 시연을 함께 보간해요. 스냅 위치는 건드리지 않아요.
        if (!previous || previous.width !== next.width || next.width > 768 || reduced?.matches
            || Math.abs(previous.scale - scale) * 402 < 6 || document.hidden
            || document.documentElement.hasAttribute('data-marketing-preview-editing')
            || Math.abs((view.visualViewport?.scale ?? 1) - 1) > 0.01 || screen.closest('[data-hero-handoff]')
            || !visible.get(screen.querySelector('iframe[data-service-preview]'))) return;
        const phone = screen.closest('.marketing-phone');
        next.animation = phone?.animate?.([{ scale: String(previous.scale / scale) }, { scale: '1' }],
            { duration: 160, easing: 'ease-out' });
    };
    const measure = () => {
        const rects = screens.map(screen => [screen, screen.clientWidth, screen.clientHeight]);
        for (const [screen, width, height] of rects) resizeScreen(screen, width, height);
    };
    const available = frame => {
        const handoff = frame.closest('[data-hero-handoff]');
        return !handoff || handoff.dataset.ready === 'true';
    };
    const activeFrame = frame => {
        const handoff = frame.closest('[data-hero-handoff]');
        return !document.hidden && visible.get(frame) === true && available(frame) && (!handoff?.inert || handoff.dataset.renderActive === 'true');
    };
    const stopTimer = frame => {
        view.clearTimeout(timers.get(frame));
        timers.delete(frame);
    };
    const fail = frame => {
        stopTimer(frame);
        delete frame.dataset.previewReady;
        delete frame.dataset.previewPainted;
        frame.dataset.previewFailed = 'true';
        frame.tabIndex = -1;
    };
    const notify = frame => {
        const active = activeFrame(frame);
        activity.set(frame, active);
        if (active && frame.dataset.started && !frame.dataset.previewReady && !frame.dataset.previewFailed) {
            if (!timers.has(frame)) timers.set(frame, view.setTimeout(() => fail(frame), PREVIEW_TIMEOUT_MS));
        } else stopTimer(frame);
        frame.contentWindow?.postMessage({ type: 'reserve:service-preview:active', active }, '*');
        if (active && progress.has(frame)) {
            const value = progress.get(frame);
            frame.contentWindow?.postMessage({ type: 'reserve:service-preview:progress', progress: value }, '*');
            sent.set(frame, value);
        }
    };
    const start = frame => {
        frame.dataset.started = 'true';
        frame.loading = 'eager';
        frame.src = frame.dataset.previewSrc;
    };
    const moving = () => document.documentElement.classList.contains('marketing-scrolling');
    const canPrepare = () => !document.hidden && !touching && scrollTimer == null && !moving() && !view.navigator.connection?.saveData;
    const load = frame => {
        if (activeFrame(frame) && !frame.dataset.started) {
            if (scrollTimer != null || touching || moving()) return;
            start(frame);
        }
        notify(frame);
    };
    // 첫 화면 아래의 탐색 시연 한 개만 미리 준비하고 재생과 응답 타이머는 보일 때 시작해요.
    const prepareExplore = () => {
        if (!canPrepare() || frames.some(frame => frame.dataset.started)) return;
        const first = frames.find(frame => {
            if (frame.dataset.servicePreview !== 'explore' || !available(frame)) return false;
            const bounds = frame.getBoundingClientRect();
            return bounds.height > 0 && bounds.top >= view.innerHeight && bounds.top < view.innerHeight * 1.5;
        });
        if (first) {
            prefetched = { frame: first, loaded: false };
            start(first);
        }
    };
    let idle;
    const scheduleExplore = () => {
        idle = view.requestIdleCallback ? view.requestIdleCallback(prepareExplore) : view.setTimeout(prepareExplore, 300);
    };
    const loaded = event => {
        if (event.currentTarget === prefetched?.frame) prefetched.loaded = true;
        notify(event.currentTarget);
    };
    const ready = event => {
        const type = event.data?.type;
        if (event.origin !== 'null' || !['reserve:service-preview:ready', 'reserve:service-preview:painted',
            'reserve:service-preview:unavailable', 'reserve:service-preview:editing'].includes(type)) return;
        const frame = frames.find(candidate => candidate.contentWindow === event.source);
        if (!frame) return;
        if (type === 'reserve:service-preview:editing') {
            const { editing } = event.data;
            if (typeof editing === 'boolean' && (!editing || activeFrame(frame))) setEditing?.(frame, editing);
            return;
        }
        if (type === 'reserve:service-preview:unavailable') { fail(frame); return; }
        delete frame.dataset.previewFailed;
        frame.dataset.previewReady = 'true';
        frame.removeAttribute('tabindex');
        if (type === 'reserve:service-preview:painted') frame.dataset.previewPainted = 'true';
        notify(frame);
        document.dispatchEvent(new view.Event('reserve:service-preview-ready'));
    };
    const retry = event => {
        const button = event.target.closest?.('[data-service-preview-retry]');
        const frame = button?.closest('.marketing-phone-content')?.querySelector('iframe[data-service-preview]');
        if (!frame?.dataset.previewFailed) return;
        delete frame.dataset.previewFailed;
        delete frame.dataset.started;
        load(frame);
    };
    const visibility = () => frames.forEach(load);
    const observer = typeof view.IntersectionObserver === 'function' ? new view.IntersectionObserver(entries => {
        for (const entry of entries) {
            visible.set(entry.target, entry.isIntersecting);
            load(entry.target);
        }
    }, { threshold: 0.01 }) : null;
    // 화면 밖 iframe은 로드가 끝나도 첫 그리기가 미뤄져요. 제목이 쉴 때 본문과 합성을 한 번씩 준비해요.
    const preparePaint = phase => {
        if (!prefetched?.loaded || !observer || !view.requestIdleCallback || !canPrepare() || view.scrollY !== 0) return;
        const { frame } = prefetched;
        if (phase === 'typed') prefetched = undefined;
        if (phase === 'erased' && frame.dataset.previewReady) return;
        cancelPaint?.();
        const media = frame.closest('.marketing-feature-media.reveal:not(.rv)');
        if (!media || media.inert || frame.dataset.previewFailed || visible.get(frame)) return;
        let timer;
        const release = () => {
            for (const name of PAINT_INTERRUPTS) view.removeEventListener(name, release, true);
            if (timer == null) view.cancelIdleCallback(paintIdle);
            else {
                view.clearTimeout(timer);
                delete media.dataset.previewPaint;
                media.inert = false;
                observer.observe(frame);
            }
            cancelPaint = undefined;
        };
        cancelPaint = release;
        for (const name of PAINT_INTERRUPTS) view.addEventListener(name, release, { passive: true, capture: true });
        const paintIdle = view.requestIdleCallback(() => {
            const bounds = frame.getBoundingClientRect();
            if (!canPrepare() || view.scrollY !== 0 || !bounds.height || bounds.top < view.innerHeight
                || media.classList.contains('rv') || view.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                release();
                return;
            }
            // 준비 중인 레이어는 실제 노출·재생·초점 대상으로 취급하지 않아요.
            observer.unobserve(frame);
            media.inert = true;
            media.dataset.previewPaint = phase;
            timer = view.setTimeout(release, PAINT_WINDOW_MS);
        });
    };
    const checkVisibility = () => {
        const height = view.visualViewport?.height ?? view.innerHeight;
        for (const frame of frames) {
            const bounds = frame.getBoundingClientRect();
            const intersecting = bounds.height > 0 && bounds.top < height && bounds.bottom > 0;
            if (visible.get(frame) === intersecting) continue;
            visible.set(frame, intersecting);
            load(frame);
        }
    };
    const resize = () => {
        if (!sizeObserver) measure();
        if (!observer) checkVisibility();
    };
    const startVisible = () => {
        for (const frame of frames) {
            if (!frame.dataset.started && activeFrame(frame)) load(frame);
        }
    };
    const touch = event => {
        touching = event.touches.length > 0;
        if (!touching) startVisible();
    };
    const settle = () => {
        // 프레임 지연으로 입력이 잠시 끊겨도 로고나 단계 버튼의 이동 중에는 지나치는 시연을 열지 않아요.
        if (moving()) {
            scrollTimer = view.setTimeout(settle, SCROLL_SETTLE_MS);
            return;
        }
        scrollTimer = undefined;
        startVisible();
    };
    const scroll = () => {
        view.clearTimeout(scrollTimer);
        scrollTimer = view.setTimeout(settle, SCROLL_SETTLE_MS);
        if (!observer) checkVisibility();
    };
    const sizeObserver = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(entries => {
        for (const { target, contentRect } of entries) resizeScreen(target, contentRect.width, contentRect.height);
    }) : null;
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('click', retry);
    view.addEventListener('message', ready);
    view.addEventListener('pageshow', visibility);
    view.addEventListener('resize', resize);
    view.addEventListener('scroll', scroll, { passive: true });
    const touchEvents = ['touchstart', 'touchend', 'touchcancel'];
    for (const name of touchEvents) view.addEventListener(name, touch, { passive: true, capture: true });
    for (const frame of frames) {
        frame.addEventListener('load', loaded);
        observer?.observe(frame);
    }
    screens.forEach(screen => sizeObserver?.observe(screen));
    // 첫 관찰 콜백 전에도 보이는 미리보기의 배율을 맞춰요.
    if (sizeObserver) measure();
    resize();
    if (document.readyState === 'complete') scheduleExplore();
    else view.addEventListener('load', scheduleExplore, { once: true });
    return {
        preparePaint,
        progress: (scene, value) => {
            const frame = scene.querySelector('iframe[data-service-preview]');
            if (!frame || !Number.isFinite(value)) return;
            const next = Math.max(0, Math.min(1, value)), previous = sent.get(frame);
            progress.set(frame, next);
            if (activeFrame(frame)) {
                if (!frame.dataset.started) load(frame);
                else if (activity.get(frame) !== activeFrame(frame) || previous == null || Math.abs(previous - next) >= 0.004) notify(frame);
            }
        },
        dispose: () => {
            cancelPaint?.();
            prefetched = undefined;
            observer?.disconnect();
            sizeObserver?.disconnect();
            for (const size of sizes.values()) size.animation?.cancel();
            sizes.clear();
            document.removeEventListener('visibilitychange', visibility);
            document.removeEventListener('click', retry);
            view.removeEventListener('message', ready);
            view.removeEventListener('load', scheduleExplore);
            if (idle != null) {
                if (view.requestIdleCallback) view.cancelIdleCallback(idle);
                else view.clearTimeout(idle);
            }
            view.removeEventListener('pageshow', visibility);
            view.removeEventListener('resize', resize);
            view.removeEventListener('scroll', scroll);
            for (const name of touchEvents) view.removeEventListener(name, touch, true);
            view.clearTimeout(scrollTimer);
            for (const frame of frames) {
                stopTimer(frame);
                frame.removeEventListener('load', loaded);
            }
        },
    };
}
