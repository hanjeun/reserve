import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AdminAdsTab from './AdminAdsTab';
import adService from '../../services/adService';
import { advanceSession } from '../../api/sessionScope';

const state = vi.hoisted(() => ({ sanction: null, message: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/adService', () => ({ default: { getAllAds: vi.fn(), suspendAd: vi.fn() } }));
vi.mock('../../hooks', () => ({
    useMessage: () => ({ message: state.message }),
    useQueryParamsState: defaults => [defaults, vi.fn()],
}));
vi.mock('../../hooks/useDebounce', () => ({ default: value => value }));
vi.mock('./SanctionModal', () => ({ default: props => { state.sanction = props; return props.open && <section role="dialog">
    <button onClick={() => props.onOk({ reason: '시험 중단' })}>중단 확인</button><button onClick={props.onCancel}>닫기</button>
</section>; } }));
vi.mock('../common', () => ({
    Button: ({ children, onClick, loading, disabled }) => <button onClick={onClick} aria-busy={loading || undefined} disabled={disabled}>{children}</button>,
    AdminTableSkeleton: () => <span>조회 중</span>, DataState: () => null, FilterToolbar: () => null,
    PagedDataTable: ({ columns, dataSource, placeholder }) => placeholder || <>{dataSource.map(row => <div key={row.id}>
        {columns.find(column => column.key === 'actions').render(null, row)}
    </div>)}</>,
}));
let client;
beforeEach(() => {
    vi.clearAllMocks();
    adService.getAllAds.mockResolvedValue({ content: [{ id: 73, storeName: '시험 가게', status: 'ACTIVE' }], page: { totalElements: 1 } });
    adService.suspendAd.mockResolvedValue(null);
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => client.clear());
const mount = () => render(<QueryClientProvider client={client}><AdminAdsTab /></QueryClientProvider>);

it('suspends the selected ad once and ignores a late confirmation after the target is cleared', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /중단$/ }));
    await act(async () => { await state.sanction.onOk({ reason: '시험 중단' }); });
    expect(adService.suspendAd).toHaveBeenCalledWith(73, '시험 중단');
    await waitFor(() => expect(state.sanction.open).toBe(false));
    await act(async () => { await state.sanction.onOk({ reason: '늦은 확인' }); });
    expect(adService.suspendAd).toHaveBeenCalledTimes(1);
});

it('canceling the reason dialog prevents a late callback from suspending the ad', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /중단$/ }));
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await act(async () => { await state.sanction.onOk({ reason: '늦은 확인' }); });
    expect(adService.suspendAd).not.toHaveBeenCalled();
});

it('중단 확인은 한 번만 처리하고 모달 뒤의 목록 버튼에는 로딩을 표시하지 않아요', async () => {
    const request = Promise.withResolvers();
    adService.suspendAd.mockReturnValueOnce(request.promise);
    mount();
    const row = await screen.findByRole('button', { name: /중단$/ });
    fireEvent.click(row);
    const submit = state.sanction.onOk;
    act(() => { void submit({ reason: '확인' }); void submit({ reason: '중복' }); });
    await waitFor(() => expect(state.sanction.loading).toBe(true));
    expect(adService.suspendAd).toHaveBeenCalledExactlyOnceWith(73, '확인');
    expect(row).not.toHaveAttribute('aria-busy');
    expect(row).toBeDisabled();
    await act(async () => request.resolve(null));
    await waitFor(() => expect(state.sanction.open).toBe(false));
    expect(row).toBeEnabled();
});

it('취소한 제재 창의 이전 확인은 같은 행을 다시 열어도 실행되지 않아요', async () => {
    mount();
    const row = await screen.findByRole('button', { name: /중단$/ });
    fireEvent.click(row);
    const previous = state.sanction.onOk;
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    fireEvent.click(row);
    await act(async () => { await previous({ reason: '취소됨' }); });
    expect(adService.suspendAd).not.toHaveBeenCalled();
    expect(state.sanction.open).toBe(true);
    await act(async () => { await state.sanction.onOk({ reason: '새 사유' }); });
    expect(adService.suspendAd).toHaveBeenCalledExactlyOnceWith(73, '새 사유');
});

it('세션 전환 뒤 이전 중단 결과 알림을 띄우지 않아요', async () => {
    const request = Promise.withResolvers();
    adService.suspendAd.mockReturnValueOnce(request.promise);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /중단$/ }));
    let submitted;
    act(() => { submitted = state.sanction.onOk({ reason: '확인' }); });
    await waitFor(() => expect(adService.suspendAd).toHaveBeenCalledOnce());
    advanceSession();
    await act(async () => { request.resolve(null); await submitted; });
    expect(state.message.success).not.toHaveBeenCalled();
    expect(state.message.error).not.toHaveBeenCalled();
});
