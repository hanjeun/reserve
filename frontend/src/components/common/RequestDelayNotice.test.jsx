import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { advanceSession, currentSession } from '../../api/sessionScope';
import { cancelServiceAdmission } from '../../api/serviceAdmissionGate';
import RequestDelayNotice from './RequestDelayNotice';

const message = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message }) }));
vi.mock('../../utils/skeletonDelay', () => ({ skeletonDelayInterceptor: async () => {} }));

const close = vi.fn();
const tick = ms => act(() => vi.advanceTimersByTimeAsync(ms));
const text = () => message.info.mock.lastCall?.[0].content.props.children;
function request(url, options = {}) {
    let resolve, reject, sent;
    const adapter = vi.fn(config => new Promise((yes, no) => {
        sent = config;
        resolve = data => yes({ config, status: 200, headers: {}, data: data ?? { success: true, data: 'ok' } });
        reject = (status, data) => no({ config, response: { status, data: { success: false, data } } });
    }));
    const result = api({ url, ...options, adapter }).catch(error => error);
    return {
        adapter, result, resolve: data => resolve(data), reject: (...args) => reject(...args),
        progress: event => sent.onDownloadProgress(event),
    };
}

describe('slow foreground requests', () => {
    let skeleton;
    beforeEach(() => {
        vi.useFakeTimers();
        advanceSession();
        message.info.mockReset().mockReturnValue(close);
        close.mockClear();
        render(<MemoryRouter><RequestDelayNotice /><Link to="/other">이동</Link>
            <div data-testid="loader" className="reserve-skeleton-block" /></MemoryRouter>);
        skeleton = screen.getByTestId('loader');
        vi.spyOn(skeleton, 'getClientRects').mockReturnValue([{}]);
    });
    afterEach(() => {
        cleanup();
        cancelServiceAdmission(currentSession().epoch);
        advanceSession();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('leaves a short request completely silent and keeps the same skeleton mounted', async () => {
        const store = request('/api/stores/2');
        await tick(2499);
        store.resolve();
        expect(await store.result).toBe('ok');
        await tick(10000);
        expect(message.info).not.toHaveBeenCalled();
        expect(screen.getByTestId('loader')).toBe(skeleton);
    });

    it('shows two accurate messages on one key and closes on completion', async () => {
        const search = request('/api/v1/search?keyword=private');
        await tick(2499);
        expect(message.info).not.toHaveBeenCalled();
        await tick(1);
        expect(text()).toBe('검색 중이에요.');
        await tick(5500);
        expect(text()).toBe('검색이 지연되고 있어요.');
        expect(message.info.mock.calls.map(([options]) => options.key)).toEqual(['reserve-request-delay', 'reserve-request-delay']);
        expect(screen.getByTestId('loader')).toBe(skeleton);
        search.resolve();
        expect(await search.result).toBe('ok');
        expect(close).toHaveBeenCalledOnce();
    });

    it.each([
        ['get', '/api/v1/stores/00000000-0000-4000-8000-000000000081', '가게 정보를 불러오고 있어요.'],
        ['get', '/api/feed/posts/00000000-0000-4000-8000-000000000501', '소식을 불러오고 있어요.'],
        ['get', '/api/promotions/public/00000000-0000-4000-8000-000000000393', '소식을 불러오고 있어요.'],
        ['get', '/api/reservations/calendar', '예약 시간을 확인하고 있어요.'],
        ['get', '/api/reservations/88/availability', '예약 시간을 확인하고 있어요.'],
        ['post', '/api/stores', '가게 정보를 저장하고 있어요.'],
        ['post', '/api/reservations', '예약을 처리하고 있어요.'],
        ['post', '/api/waiting/stores/31/entries', '웨이팅을 접수하고 있어요.'],
        ['get', '/api/admin/mail/received/123/thread', '메일을 불러오고 있어요.'],
        ['post', '/api/inquiries/admin/5/reply', '메일을 보내고 있어요.'],
        ['post', '/api/admin/mail/bulk', '일괄 발송을 접수하고 있어요.'],
        ['post', '/api/search/workspace', '검색 중이에요.'],
    ])('keeps %s %s separate from admission and never replays a failure', async (method, path, expected) => {
        const active = request(path, { method });
        await tick(2500);
        expect(text()).toBe(expected);
        active.reject(503);
        expect(await active.result).toMatchObject({ status: 503 });
        await tick(10000);
        expect(close).toHaveBeenCalledOnce();
        expect(message.info).toHaveBeenCalledOnce();
        expect(active.adapter).toHaveBeenCalledOnce();
    });

    it('does not overlap concurrent work or cancel another request’s notice', async () => {
        const first = request('/api/stores');
        const second = request('/api/feed/posts');
        await tick(2500);
        expect(message.info).toHaveBeenCalledOnce();
        second.resolve();
        await second.result;
        expect(close).not.toHaveBeenCalled();
        first.resolve();
        await first.result;
        expect(close).toHaveBeenCalledOnce();
    });

    it.each(['route', 'abort', 'session'])('discards pending notices on %s change', async change => {
        const controller = new AbortController();
        const active = request('/api/stores', { signal: controller.signal });
        await tick(2500);
        if (change === 'session') advanceSession();
        else if (change === 'abort') controller.abort();
        else fireEvent.click(screen.getByRole('link'));
        expect(close).toHaveBeenCalledOnce();
        await tick(10000);
        expect(message.info).toHaveBeenCalledOnce();
        active.resolve();
        await active.result;
    });

    it('silences auth, polling, background reads, and automatic mail recovery', async () => {
        const quiet = [
            request('/api/member/me'), request('/api/service-admission'), request('/api/reservations/admission/status'),
            request('/api/inquiries/pending-count'), request('/api/feed/notifications/count'),
            request('/api/admin/mail/received/1/original'),
            request('/api/admin/mail/bulk/00000000-0000-4000-8000-000000000345'),
            request('/api/admin/mail/received/2/attachments/1?preview=true', { responseType: 'blob' }),
        ];
        await tick(8000);
        expect(message.info).not.toHaveBeenCalled();
        skeleton.hidden = true;
        quiet.push(request('/api/stores'));
        await tick(8000);
        expect(message.info).not.toHaveBeenCalled();
        quiet.forEach(entry => entry.resolve());
        await Promise.all(quiet.map(entry => entry.result));
    });

    it('does not put a background notice over a live queue', async () => {
        const active = request('/api/stores');
        skeleton.classList.add('reserve-admission-note');
        await tick(8000);
        expect(message.info).not.toHaveBeenCalled();
        active.resolve();
        await active.result;
    });

    it('only claims near completion with measured bytes and preserves the progress callback', async () => {
        const progress = vi.fn();
        const file = request('/api/admin/mail/sent/5/attachments/9', { responseType: 'blob', onDownloadProgress: progress });
        await tick(0);
        file.progress({ loaded: 990 });
        await tick(2500);
        expect(text()).toBe('파일을 받고 있어요.');
        file.progress({ loaded: 900, total: 1000 });
        await tick(5500);
        expect(progress).toHaveBeenCalledTimes(2);
        expect(text()).toBe('파일을 거의 다 받았어요.');
        const blob = new Blob(['photo']);
        file.resolve(blob);
        expect(await file.result).toBe(blob);
    });

    it('closes the hint on a real admission response without retrying the write', async () => {
        const save = request('/api/reservations', { method: 'post' });
        await tick(2500);
        save.reject(429, { code: 'SERVICE_ADMISSION_REQUIRED', mode: 'CORE' });
        expect(await save.result).toMatchObject({ isServiceAdmissionRequired: true });
        expect(close).toHaveBeenCalledOnce();
        await tick(12000);
        expect(message.info).toHaveBeenCalledOnce();
        expect(save.adapter).toHaveBeenCalledOnce();
    });
});
