import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { QR_LOGIN_EXCHANGE, QR_LOGIN_REQUESTS } from '../../utils/qrLoginLink';
import QrLoginDialog from './QrLoginDialog';

vi.mock('../../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../components/common', () => ({ ModalLoading: ({ text }) => <span>{text}</span> }));
vi.mock('../../components/common/ResponsiveModal', () => ({ default: ({ open, children }) => open && <div role="dialog">{children}</div> }));
vi.mock('../../components/common/RollingFieldValue', () => ({ default: ({ children }) => children }));

const issue = (index = 1, interval = 5) => ({
    id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
    code: String(index).padStart(6, '0'), interval, expiresIn: 120,
});
const pending = { state: 'PENDING' };
const complete = { state: 'COMPLETE', member: { id: 1 } };
const mfa = { state: 'MFA', mfa: { mfaRequired: true } };
const calls = url => api.post.mock.calls.filter(([endpoint]) => endpoint === url).map(([, data]) => data);
const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const refresh = () => screen.getByRole('button', { name: '새로고침' });
const qr = () => document.querySelector('.reserve-qr-symbol svg');
const setHidden = value => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(value);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
};
const onOutcome = vi.fn();
const dialog = (open = true) => <StrictMode>
    <QrLoginDialog open={open} rememberMe onOutcome={onOutcome} onClose={vi.fn()} />
</StrictMode>;
const show = async () => {
    const view = render(dialog());
    await advance(0);
    return view;
};

beforeEach(() => {
    vi.useFakeTimers();
    let count = 0;
    api.post.mockImplementation(async url => url === QR_LOGIN_REQUESTS ? issue(++count) : pending);
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetAllMocks();
});

it.each(['410', 'PENDING'])('2분마다 마지막 승인까지 확인하고 두 번째 만료 후 수동으로만 재시작한다 (%s)', async state => {
    let issued = 0, polls = 0;
    api.post.mockImplementation(async url => {
        if (url === QR_LOGIN_REQUESTS) return issue(++issued);
        if (++polls % 24 === 0 && state === '410') throw Object.assign(new Error(), { status: 410 });
        return pending;
    });
    await show();
    expect(screen.getByRole('timer')).toHaveAccessibleName('QR 남은 시간 02:00');
    await advance(4_999);
    expect(screen.getByRole('timer')).toHaveAccessibleName('QR 남은 시간 01:56');
    expect(api.post).toHaveBeenCalledTimes(1);
    await advance(115_002);
    expect(issued).toBe(2);
    expect(polls).toBe(24);
    expect(qr()).toBeInTheDocument();
    await advance(120_002);
    expect(screen.getByRole('status')).toHaveTextContent('QR이 만료됐어요.');
    expect(qr()).toBeNull();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByText(issue(2).code)).not.toBeInTheDocument();
    await advance(600_000);
    expect([issued, polls]).toEqual([2, 48]);
    fireEvent.click(refresh());
    await advance(1);
    expect(issued).toBe(3);
    expect(qr()).toBeInTheDocument();
});

it('숨김 중에는 요청하지 않고 복귀 시 한 번만 확인하며 승인 유예를 넘기면 재발급하지 않는다', async () => {
    await show();
    setHidden(true);
    await advance(85_000);
    expect(api.post).toHaveBeenCalledTimes(1);
    setHidden(false);
    await advance(1);
    expect(calls(QR_LOGIN_EXCHANGE)).toEqual([{ id: issue().id }]);
    setHidden(true);
    await advance(40_000);
    setHidden(false);
    await advance(300_000);
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(qr()).toBeNull();
    expect(refresh()).toBeEnabled();
});

it('절전 중 만료된 첫 코드의 지연 타이머로 새 QR을 요청하지 않는다', async () => {
    await show();
    vi.setSystemTime(Date.now() + 300_000);
    await advance(10_000);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(qr()).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('만료');
});

it('표시 시간이 지나면 QR은 숨기고 유예 안에 돌아온 마지막 승인은 넘긴다', async () => {
    await show();
    setHidden(true);
    await advance(123_000);
    const last = Promise.withResolvers();
    api.post.mockReturnValueOnce(last.promise);
    setHidden(false);
    await advance(1);
    expect(qr()).toBeNull();
    expect(calls(QR_LOGIN_EXCHANGE)).toHaveLength(1);
    await act(async () => last.resolve(complete));
    await advance(60_000);
    expect(onOutcome).toHaveBeenCalledExactlyOnceWith(complete);
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(1);
});

it('만료 전에 시작한 교환이 늦게 끝나도 승인 유예 안에서 한 번 더 확인한다', async () => {
    await show();
    await advance(114_999);
    const pendingPoll = Promise.withResolvers();
    api.post.mockReturnValueOnce(pendingPoll.promise).mockResolvedValueOnce(mfa);
    await advance(6_001);
    expect(qr()).toBeNull();
    expect(calls(QR_LOGIN_EXCHANGE)).toHaveLength(23);
    await act(async () => pendingPoll.resolve(pending));
    await advance(1);
    expect(calls(QR_LOGIN_EXCHANGE)).toHaveLength(24);
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(1);
    expect(onOutcome).toHaveBeenCalledExactlyOnceWith(mfa);
});

it.each([complete, mfa])('승인 확인 중 누른 새로고침보다 $state 결과가 우선한다', async result => {
    await show();
    const exchange = Promise.withResolvers();
    api.post.mockReturnValueOnce(exchange.promise);
    await advance(5_000);
    fireEvent.click(refresh());
    expect(refresh()).toBeDisabled();
    await act(async () => exchange.resolve(result));
    await advance(245_000);
    expect(onOutcome).toHaveBeenCalledExactlyOnceWith(result);
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(1);
});

it('수동 갱신은 서버 간격을 기다리고 교환 중 연타해도 한 번만 직전 코드를 교체한다', async () => {
    api.post.mockResolvedValueOnce(issue(9, 10));
    await show();
    await advance(9_999);
    expect(refresh()).toBeDisabled();
    fireEvent.click(refresh());
    expect(api.post).toHaveBeenCalledTimes(1);
    const exchange = Promise.withResolvers();
    api.post.mockReturnValueOnce(exchange.promise);
    await advance(1);
    fireEvent.click(refresh());
    fireEvent.click(refresh());
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(1);
    await act(async () => exchange.resolve(pending));
    await advance(2);
    expect(calls(QR_LOGIN_REQUESTS)).toEqual([{ rememberMe: true }, { rememberMe: true, previousId: issue(9).id }]);
    expect(refresh()).toBeDisabled();
});

it('조기 410 응답은 자동 교체 없이 새로고침만 허용한다', async () => {
    await show();
    api.post.mockRejectedValueOnce({ response: { status: 410 } });
    await advance(300_000);
    expect(qr()).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('QR을 사용할 수 없어요.');
    expect(api.post).toHaveBeenCalledTimes(2);
});

it.each([{ status: 429, retryAfterSeconds: 8 }, { isResponseUnconfirmed: true }])(
    '발급 재시도는 안내받은 시간과 증가하는 간격을 지키고 세 번째 실패 시 멈춘다 (%j)', async failure => {
        api.post.mockRejectedValue(failure);
        await show();
        await advance((failure.retryAfterSeconds ?? 5) * 1000 - 1);
        expect(api.post).toHaveBeenCalledTimes(1);
        await advance(10_000);
        expect(api.post).toHaveBeenCalledTimes(2);
        await advance(1);
        expect(screen.getByRole('status')).toHaveTextContent('확인을 멈췄어요.');
        expect(refresh()).toBeDisabled();
        await advance(600_000);
        expect(refresh()).toBeEnabled();
        expect(api.post).toHaveBeenCalledTimes(3);
    },
);

it('교환 제한 중에는 새로고침이나 창 재진입으로 재시도 대기를 건너뛰지 않는다', async () => {
    const view = await show();
    api.post.mockRejectedValueOnce({ status: 429, retryAfterSeconds: 30 });
    await advance(5_000);
    expect(refresh()).toBeDisabled();
    fireEvent.click(refresh());
    view.rerender(dialog(false));
    view.rerender(dialog());
    await advance(29_999);
    expect(api.post).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(2);
});

it('승인 확인이 연속 실패하면 표시와 자동 교체를 모두 멈추고 사용자 요청으로만 재개한다', async () => {
    await show();
    api.post.mockRejectedValue({ isResponseUnconfirmed: true });
    await advance(300_000);
    expect(calls(QR_LOGIN_EXCHANGE)).toHaveLength(3);
    expect(calls(QR_LOGIN_REQUESTS)).toHaveLength(1);
    expect(qr()).toBeNull();
    api.post.mockResolvedValueOnce(issue(2));
    fireEvent.click(refresh());
    await advance(1);
    expect(calls(QR_LOGIN_REQUESTS)[1].previousId).toBe(issue().id);
    expect(qr()).toBeInTheDocument();
});

it('창을 닫으면 교환을 중단하고 뒤늦게 온 응답을 무시한다', async () => {
    const view = await show();
    const exchange = Promise.withResolvers();
    api.post.mockReturnValueOnce(exchange.promise);
    await advance(5_000);
    const [, , config] = api.post.mock.calls[1];
    expect(config.skipAuthRefresh).toBe(true);
    view.rerender(dialog(false));
    expect(config.signal.aborted).toBe(true);
    await act(async () => exchange.resolve(complete));
    await advance(245_000);
    expect(onOutcome).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledTimes(2);
});
