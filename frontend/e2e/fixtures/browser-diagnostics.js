import { createHash } from 'node:crypto';

const consoleLevels = new Set(['error', 'warning', 'assert']);
const knownMessages = [
    [/hydration|did not match server-rendered/i, 'React hydration mismatch'],
    [/Each child in a list should have a unique/i, 'React list key warning'],
    [/Invalid DOM property|validateDOMNesting|cannot be a descendant/i, 'React DOM markup warning'],
    [/changing an (?:uncontrolled|controlled) input/i, 'React controlled input warning'],
    [/findDOMNode is not|findDOMNode is deprecated/i, 'React findDOMNode warning'],
    [/ResizeObserver loop/i, 'ResizeObserver loop'],
    [/preloaded using link preload but not used/i, 'Preloaded resource not used'],
    [/Content Security Policy|violates (?:the following )?CSP/i, 'Content Security Policy'],
    [/CORS policy|Cross-Origin Request Blocked/i, 'Cross-origin request blocked'],
    [/Permissions policy violation|Permissions-Policy/i, 'Permissions Policy'],
    [/Deprecation|deprecated/i, 'Deprecated browser or library API'],
    [/blocked aria-hidden/i, 'Focused element inside aria-hidden'],
    [/no accessible name|missing accessible name/i, 'Missing accessible name'],
    [/net::ERR_[A-Z_]+/, 'Browser resource error'],
];

function localPath(url, origin, alsoAllowed = []) {
    try {
        const parsed = new URL(url, origin);
        if (parsed.origin !== origin && !alsoAllowed.includes(parsed.origin)) return undefined;
        return parsed.pathname
            .replace(/\/(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[a-f\d]{20,}|\d+)(?=\/|$)/gi, '/:id')
            .replace(/\/[^/]*%[^/]*(?=\/|$)/g, '/:value');
    } catch {
        return undefined;
    }
}

function signature(text) {
    // 원문 대신 원인을 재현할 수 있는 분류와 서명을 남긴다.
    const category = knownMessages.find(([pattern]) => pattern.test(text))?.[1] ?? 'Unclassified browser message';
    const digest = createHash('sha256').update(text).digest('hex').slice(0, 10);
    return category + ' [' + digest + ']';
}

function issueReasons(details) {
    const values = Object.values(details ?? {}).flatMap(info => Object.entries(info ?? {}).flatMap(([key, value]) => {
        if (!/(?:Reason|Reasons|Type)$/.test(key)) return [];
        return (Array.isArray(value) ? value : [value]).filter(item => typeof item === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,90}$/.test(item));
    }));
    return [...new Set(values)].sort().join(', ');
}

export async function collectBrowserDiagnostics(page, { origin, apiOrigins = [], captureIssues = true, expectedHttp = () => false }) {
    const entries = new Map();
    const add = (kind, detail, path = '') => {
        const key = JSON.stringify([kind, detail, path]);
        const item = entries.get(key);
        if (item) item.count++;
        else entries.set(key, { kind, detail, path, count: 1 });
    };
    const onConsole = message => {
        const type = message.type();
        if (!consoleLevels.has(type)) return;
        const { url, lineNumber } = message.location();
        const path = url && localPath(url, origin, apiOrigins);
        if (url && !path) return;
        const text = message.text();
        // 브라우저의 리소스 오류는 상태 코드 또는 네트워크 오류와 함께 이미 수집한다.
        if (/^Failed to load resource:/i.test(text)) return;
        add(type === 'warning' ? 'console-warning' : 'console-error', signature(text),
            path && Number.isInteger(lineNumber) ? path + ':' + (lineNumber + 1) : path);
    };
    const onPageError = error => {
        const name = /^(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|AggregateError|DOMException)$/.test(error.name) ? error.name : 'Error';
        const ownFrame = error.stack?.split('\n').find(line => line.includes(origin + '/'));
        const location = ownFrame?.match(/(https?:\/\/[^\s)]+):(\d+):\d+\)?\s*$/);
        const path = location && localPath(location[1], origin);
        add('javascript-exception', name + ' ' + signature(error.message), path ? path + ':' + location[2] : '');
    };
    const onResponse = response => {
        const path = localPath(response.url(), origin, apiOrigins);
        const code = response.status();
        const method = response.request().method();
        if (path && code >= 400 && !expectedHttp(method, path, code)) {
            add(code >= 500 ? 'http-server-error' : 'http-client-error', method + ' ' + code, path);
        }
    };
    const onRequestFailed = request => {
        const path = localPath(request.url(), origin, apiOrigins);
        if (!path) return;
        const failure = request.failure()?.errorText ?? '';
        const code = /net::ERR_[A-Z_]+/.exec(failure)?.[0] ?? 'REQUEST_FAILED';
        if (code === 'net::ERR_BLOCKED_BY_CLIENT' && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return;
        add(code === 'net::ERR_ABORTED' ? 'request-cancelled' : 'network-error', request.method() + ' ' + code, path);
    };
    const onCrash = () => add('javascript-exception', 'Chromium renderer crashed');
    const listeners = { console: onConsole, pageerror: onPageError, response: onResponse, requestfailed: onRequestFailed, crash: onCrash };
    for (const [event, listener] of Object.entries(listeners)) page.on(event, listener);

    const recordedIssues = new Set();
    const rememberIssue = issue => {
        const reasons = issueReasons(issue.details);
        const detail = reasons ? issue.code + ' (' + reasons + ')' : issue.code;
        if (!recordedIssues.has(detail)) add('chrome-issue', detail);
        recordedIssues.add(detail);
    };
    let cdp;
    if (captureIssues) {
        cdp = await page.context().newCDPSession(page);
        cdp.on('Audits.issueAdded', ({ issue }) => rememberIssue(issue));
        await cdp.send('Audits.enable');
    }
    return {
        read: () => [...entries.values()],
        reset() {
            entries.clear();
            recordedIssues.clear();
        },
        async checkForms() {
            if (!cdp) return;
            const { formIssues } = await cdp.send('Audits.checkFormsIssues');
            for (const details of formIssues ?? []) rememberIssue({ code: 'GenericIssue', details: { genericIssueDetails: details } });
        },
        async stop() {
            for (const [event, listener] of Object.entries(listeners)) page.off(event, listener);
            if (cdp) await cdp.detach();
        },
    };
}
