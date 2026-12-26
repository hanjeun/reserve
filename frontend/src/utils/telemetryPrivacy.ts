import type { Breadcrumb, Event } from '@sentry/react';
import type { ReplayFrameEvent } from '@sentry/replay';

// SDK는 같은 출처 요청에서만 경로도 검사한다. 외부 URL의 쿼리나 유사 호스트에는 추적 헤더를 붙이지 않는다.
export const tracePropagationTargets = [
    /^\/api(?:[/?#]|$)/,
    /^https:\/\/(?:app\.)?reserve\.it\.kr\/api(?:[/?#]|$)/,
    ...(globalThis.location?.hostname === 'localhost' ? [/^https?:\/\/localhost(?::\d+)?\/api(?:[/?#]|$)/] : []),
];

const URL_FIELDS = new Set(['url', 'href', 'from', 'to', 'filename', 'abs_path', 'url.full', 'http.url']);
const PRIVATE_URL_FIELDS = new Set(['url.query', 'url.fragment', 'http.query', 'http.fragment', 'query_string']);
const stripUrlDetails = (value: string) => value.split(/[?#]/, 1)[0];
const hasUrlDetails = (value: unknown) => typeof value === 'string' && /[?#]/.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function scrub<T extends object>(value: T): T;
function scrub(value: unknown, key: string, seen: WeakMap<object, object>): unknown;
function scrub(value: unknown, key = '', seen = new WeakMap<object, object>()): unknown {
    if (PRIVATE_URL_FIELDS.has(key)) return '[Filtered]';
    if (typeof value === 'string') {
        if (URL_FIELDS.has(key) || /^(?:[a-z][a-z0-9+.-]*:\/\/|\/)/i.test(value)) return stripUrlDetails(value);
        return value.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, stripUrlDetails);
    }
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    const result = Array.isArray(value) ? [] : {};
    seen.set(value, result);
    for (const [field, item] of Object.entries(value)) {
        if (field !== '__proto__') Reflect.set(result, field, scrub(item, field, seen));
    }
    return result;
}

export function createTelemetryPrivacy(getPageUrl: () => string | undefined = () => globalThis.location?.href) {
    let privatePageVisited = hasUrlDetails(getPageUrl());
    const observeNavigation = (breadcrumb: unknown) => {
        if (isRecord(breadcrumb) && breadcrumb.category === 'navigation' && isRecord(breadcrumb.data)) {
            privatePageVisited ||= hasUrlDetails(breadcrumb.data.from) || hasUrlDetails(breadcrumb.data.to);
        }
    };
    const processEvent = <T extends Event>(event: T): T | null => {
        privatePageVisited ||= hasUrlDetails(getPageUrl());
        if (event.type === 'replay_event') {
            privatePageVisited ||= 'urls' in event && Array.isArray(event.urls) && event.urls.some(hasUrlDetails);
            // Replay 원본 메타데이터는 사용자 콜백을 거치지 않아 URL 정보가 있던 문서의 녹화는 전송하지 않는다.
            if (privatePageVisited) return null;
        }
        return scrub(event);
    };
    return {
        integration: { name: 'ReserveTelemetryPrivacy', processEvent },
        beforeSend: processEvent,
        beforeBreadcrumb: (breadcrumb: Breadcrumb) => { observeNavigation(breadcrumb); return scrub(breadcrumb); },
        beforeAddRecordingEvent: (event: ReplayFrameEvent) => {
            if (isRecord(event.data) && event.data.tag === 'breadcrumb') observeNavigation(event.data.payload);
            return scrub(event);
        },
    };
}

export const telemetryPrivacy = createTelemetryPrivacy();
