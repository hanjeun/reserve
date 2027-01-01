import type { Breadcrumb, Event, makeFetchTransport } from '@sentry/react';
import type { ReplayFrameEvent } from '@sentry/replay';
import { REGION_OPTIONS } from '../constants/regions';

// SDK는 같은 출처 요청에서만 경로도 검사한다. 외부 URL의 쿼리나 유사 호스트에는 추적 헤더를 붙이지 않는다.
export const tracePropagationTargets = [
    /^\/api(?:[/?#]|$)/,
    /^https:\/\/(?:app\.)?reserve\.it\.kr\/api(?:[/?#]|$)/,
    ...(globalThis.location?.hostname === 'localhost' ? [/^https?:\/\/localhost(?::\d+)?\/api(?:[/?#]|$)/] : []),
];

const URL_FIELDS = new Set(['url', 'href', 'src', 'from', 'to', 'filename', 'abs_path', 'url.full', 'http.url']);
const PRIVATE_URL_FIELDS = new Set(['url.query', 'url.fragment', 'http.query', 'http.fragment', 'query_string']);
const stripUrlDetails = (value: string) => value.split(/[?#]/, 1)[0];
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const PUBLIC_PARAMS = new Set(['region', 'domain', 'page', 'size', 'tab', 'kind', 'sort', 'view', 'category', 'type', 'filter']);

const PUBLIC_REGIONS = new Set([
    ...REGION_OPTIONS.flatMap(({ value, label }) => label.endsWith('시') ? [value, label, value + '시'] : [value, label]),
    '강원도', '전라북도', '제주도',
]);
const STORE_DETAIL = /^\/store\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\/?$/i;

function publicDistrict(path: string, value: string) {
    if (!['/', '/stores', '/waiting', '/feed'].includes(path)) return false;
    const parts = value.split(' ');
    return parts.length === 2 && PUBLIC_REGIONS.has(parts[0]) && /^[가-힣]{1,8}[시군구]$/.test(parts[1]);
}

// 화면 상태가 포함된 URL도 세부값은 지워요. 검색어·인증값·알 수 없는 형식은 녹화 자체를 막아요.
function privateUrl(value: unknown) {
    if (typeof value !== 'string' || !/[?#]/.test(value)) return false;
    try {
        const url = new URL(value, 'https://reserve.it.kr');
        if (url.hash && !/^#[a-z][a-z-]{0,39}$/.test(url.hash)) return true;
        for (const [key, param] of url.searchParams) {
            if (key === 'region' && publicDistrict(url.pathname, param)) continue;
            if (key === 'redirect' && url.pathname === '/login' && STORE_DETAIL.test(param)) continue;
            if (key === 'redirect' && url.pathname === '/login'
                && /^\/(?:my(?:-page|-reservations)?|profile|stores|guide\/(?:user|common|business))?\/?$/.test(param)
                && !param.startsWith('//')) continue;
            if (!PUBLIC_PARAMS.has(key) || !/^[a-zA-Z0-9가-힣_-]{0,32}$/.test(param)) return true;
        }
        return false;
    } catch {
        return true;
    }
}

const hasPrivateReplayUrl = (value: unknown) => isRecord(value) && Array.isArray(value.urls) && value.urls.some(privateUrl);
type Transport = ReturnType<typeof makeFetchTransport>;
type TransportItem = Parameters<Transport['send']>[0][1][number];
const ADDRESS = /addr(?:Coord|Link)Api|business\.juso\.go\.kr|juso[_ .-]?(?:coord|distance|building|address)|confmKey|bdMgtSn|rnMgtSn|admCd|udrtYn|buldMnnm|buldSlno|roadAddr|jibunAddr|\/api\/(?:v\d+\/)?address\b/i;
const DISTANCE = /sort["']?\s*[:=]\s*["']?distance|epsg[: _-]?5179|distanceBand|distanceCandidates|kilometres|(?:east|north)Metres|(?:^|[^a-z])(?:east|north)["']?\s*[:=]/i;
const LOCATION = /위도|경도|좌표|latitude|longitude|latlng|latlon|coordinates?|easting|northing|(?:^|[^a-z0-9])(?:store|user|current|visitor|center|geo)?(?:ent[_-]?[xy]|coords?|lng|lat|lon)(?![a-z0-9])/i;
const LOCATION_PAIR = /(?:^|[^\d])(?:\d{1,3}\.\d{2,}\s{0,8}["']?[,;/+ ]\s{0,8}["']?-?\d{1,3}\.\d{2,}|\d{6,7}(?:\.\d+)?\s{0,8}["']?[,;/+ ]\s{0,8}["']?\d{6,7}(?:\.\d+)?(?!\d))/;
const SVG_PATH = /(?:^|[^a-z0-9])d["']?\s*[:=]\s*["']m[mlhvcsqtaze.,+\d\s-]+["']/gi;
const ID_LIST = /(?:^|[^a-z0-9])(?:(?:user|order|payment|store|reservation|request)_?)?ids?["']?(?:\s*[:=]\s*|\s+)\[?["']?\d{1,12}(?:["']?\s*,\s*["']?\d{1,12}){1,64}(?![\d.])/gi;
const CAPACITY = /(?:^|[^a-z0-9])(?:[a-z_]{0,32}bytes|memory|heap|메모리|바이트)["']?(?:\s*[:=]\s*|\s+)["']?\d{1,12}\s*\/\s*\d{1,12}(?![\d.])|(?:^|[^\d.])\d{1,12}\s*\/\s*\d{1,12}\s*(?:bytes?|[kmgt]i?b|바이트)(?![a-z0-9])/gi;

function containsLocation(text: string) {
    if (ADDRESS.test(text) || DISTANCE.test(text) || LOCATION.test(text)) return true;
    if (!LOCATION_PAIR.test(text)) return false;
    const numbers = text.replace(SVG_PATH, '_').replace(ID_LIST, '_').replace(CAPACITY, '_');
    return LOCATION_PAIR.test(numbers);
}

// URL·오류 문자열·중첩 필드를 같은 기준으로 검사한다. 해석할 수 없는 자료는 전송하지 않는다.
function hasLocation(value: unknown): boolean {
    if (value == null) return false;
    try {
        let text = typeof value === 'string' ? value : JSON.stringify(value);
        for (let pass = 0; pass <= 2; pass++) {
            if (text.includes('\\')) text = text.replace(/\\+/g, '\\').replace(/\\(["/])/g, '$1');
            if (containsLocation(text)) return true;
            // 원본 기록을 변경하지 않고 디코딩할 때마다 새로 드러난 위치 키도 확인해요.
            const normalized = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
            if (normalized !== text && containsLocation(normalized)) return true;
            text = normalized;
            if (!/%[\da-f]{2}|\\u[\da-f]{4}/i.test(text)) return false;
            if (pass === 2) return true;
            text = decodeURIComponent(text.replace(/%(?![\da-f]{2})/gi, '%25'))
                .replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        }
    } catch {
        return true;
    }
    return true;
}

function withoutLocationBreadcrumbs<T>(value: T): T {
    if (!isRecord(value) || !Array.isArray(value.breadcrumbs)) return value;
    const breadcrumbs = value.breadcrumbs.filter(crumb => !hasLocation(crumb));
    return breadcrumbs.length === value.breadcrumbs.length ? value : { ...value, breadcrumbs };
}

// Replay 콜백은 사용자 정의 이벤트만 받아요. DOM 스냅샷은 전송 직전에 두 형식 모두 확인해요.
const MAX_REPLAY_SIZE = 20_000_000;

function scrubRecording(text: string) {
    const line = text.indexOf('\n');
    if (line <= 0 || line > 4096 || text.length - line - 1 > MAX_REPLAY_SIZE) return null;
    try {
        const header: unknown = JSON.parse(text.slice(0, line));
        const frames: unknown = JSON.parse(text.slice(line + 1));
        if (!isRecord(header) || !Number.isSafeInteger(header.segment_id) || !Array.isArray(frames)) return null;
        if (frames.some(frame => frame?.type === 4 && privateUrl(frame.data?.href))) return null;
        return JSON.stringify(scrub(header)) + '\n' + JSON.stringify(scrub(frames));
    } catch {
        return null;
    }
}

async function compressRecording(text: string): Promise<Uint8Array | null> {
    if (typeof CompressionStream === 'undefined') return null;
    try {
        const body = text.indexOf('\n') + 1;
        const prefix = new TextEncoder().encode(text.slice(0, body));
        const stream = new Response(text.slice(body)).body?.pipeThrough(new CompressionStream('deflate'));
        if (!stream) return null;
        const data = new Uint8Array(await new Response(stream).arrayBuffer());
        const result = new Uint8Array(prefix.length + data.length);
        result.set(prefix);
        result.set(data, prefix.length);
        return result;
    } catch {
        return null;
    }
}

async function readReplay(data: Uint8Array): Promise<string | null> {
    const line = data.indexOf(10);
    if (line <= 0 || line > 4096 || typeof DecompressionStream === 'undefined') return null;
    try {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const prefix = decoder.decode(data.subarray(0, line));
        const stream = new Response(data.slice(line + 1)).body?.pipeThrough(new DecompressionStream('deflate'));
        if (!stream) return null;
        const reader = stream.getReader();
        let size = 0;
        let text = prefix + '\n';
        for (;;) {
            const part = await reader.read();
            if (part.done) return text + decoder.decode();
            size += part.value.byteLength;
            if (size > MAX_REPLAY_SIZE) {
                await reader.cancel();
                return null;
            }
            text += decoder.decode(part.value, { stream: true });
        }
    } catch {
        return null;
    }
}

function scrub<T extends object>(value: T): T;
function scrub(value: unknown, key: string, seen: WeakMap<object, object>): unknown;
function scrub(value: unknown, key = '', seen = new WeakMap<object, object>()): unknown {
    if (PRIVATE_URL_FIELDS.has(key)) return '[Filtered]';
    if (typeof value === 'string') {
        if (!/[?#]/.test(value)) return value;
        if (URL_FIELDS.has(key) || /^(?:[a-z][a-z0-9+.-]*:\/\/|\/)/i.test(value)) return stripUrlDetails(value);
        return value.replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|[\s"'(]\/)[^\s"'<>]+/gi, stripUrlDetails);
    }
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    const result = Array.isArray(value) ? [] : {};
    seen.set(value, result);
    for (const [field, item] of Object.entries(value)) {
        if (field !== '__proto__') Reflect.set(result, field, scrub(item, key === 'urls' ? 'url' : field, seen));
    }
    return result;
}

export function createTelemetryPrivacy(getPageUrl: () => string | undefined = () => globalThis.location?.href) {
    let privatePageVisited = privateUrl(getPageUrl());
    const restricted = (data: unknown) => {
        const page = getPageUrl();
        const blocked = hasLocation(page) || hasLocation(data);
        privatePageVisited ||= blocked || privateUrl(page);
        return blocked;
    };
    const observeNavigation = (breadcrumb: unknown) => {
        if (isRecord(breadcrumb) && breadcrumb.category === 'navigation' && isRecord(breadcrumb.data)) {
            privatePageVisited ||= privateUrl(breadcrumb.data.from) || privateUrl(breadcrumb.data.to);
        }
    };
    const processEvent = <T extends Event>(event: T): T | null => {
        const safe = withoutLocationBreadcrumbs(event);
        if (restricted(safe)) return null;
        if (safe.type === 'replay_event') {
            privatePageVisited ||= hasPrivateReplayUrl(safe);
            if (privatePageVisited) return null;
        }
        return scrub(safe);
    };
    return {
        integration: { name: 'ReserveTelemetryPrivacy', processEvent },
        beforeSend: processEvent,
        beforeBreadcrumb: (breadcrumb: Breadcrumb) => {
            observeNavigation(breadcrumb);
            return restricted(breadcrumb) ? null : scrub(breadcrumb);
        },
        beforeAddRecordingEvent: (event: ReplayFrameEvent) => {
            if (isRecord(event.data) && event.data.tag === 'breadcrumb') observeNavigation(event.data.payload);
            return restricted(event) ? null : scrub(event);
        },
        guardTransport: (transport: Transport): Transport => {
            const skip = () => Promise.resolve({});
            return {
                flush: timeout => transport.flush(timeout),
                async send(envelope) {
                    if (restricted(envelope[0])) return skip();
                    const items: TransportItem[] = [];
                    for (const item of envelope[1]) {
                        const [header, payload] = item;
                        if (restricted(header) || header.type === 'attachment') return skip();
                        if (header.type === 'replay_recording') {
                            if (privatePageVisited) return skip();
                            const recording = payload instanceof Uint8Array ? await readReplay(payload) : payload;
                            if (typeof recording !== 'string' || restricted(recording) || privatePageVisited) return skip();
                            const clean = scrubRecording(recording);
                            if (!clean) return skip();
                            if (clean === recording) {
                                items.push(item);
                                continue;
                            }
                            if (restricted(clean)) return skip();
                            const data = payload instanceof Uint8Array ? await compressRecording(clean) : clean;
                            if (!data || privatePageVisited) return skip();
                            const length = typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength;
                            items.push([{ ...header, length }, data]);
                            continue;
                        }
                        if (ArrayBuffer.isView(payload) || payload instanceof ArrayBuffer) return skip();
                        const isEvent = header.type === 'event' || header.type === 'transaction' || header.type === 'replay_event';
                        const data = isEvent ? withoutLocationBreadcrumbs(payload) : payload;
                        if (restricted(data)) return skip();
                        if (header.type === 'replay_event') {
                            privatePageVisited ||= hasPrivateReplayUrl(data);
                            if (privatePageVisited) return skip();
                        }
                        if (isEvent) {
                            if (!isRecord(data)) return skip();
                            items.push([header, scrub(data)] as TransportItem);
                        } else items.push(item);
                    }
                    return transport.send([scrub(envelope[0]), items] as typeof envelope);
                },
            };
        },
    };
}

export const telemetryPrivacy = createTelemetryPrivacy();
