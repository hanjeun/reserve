import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TrashTab from './TrashTab';
import { advanceSession } from '../../api/sessionScope';
import { adminKeys, reviewKeys } from '../../hooks/queryKeys';

const fixture = vi.hoisted(() => ({
    get: vi.fn(), post: vi.fn(), confirm: vi.fn(), message: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('../../api/axios', () => ({ default: fixture }));
vi.mock('../../hooks', () => ({
    useMessage: () => fixture, useQueryParamsState: defaults => [defaults, vi.fn()],
}));
vi.mock('../common', () => ({
    Button: ({ children, onClick, disabled, loading }) =>
        <button disabled={disabled || loading} onClick={onClick} aria-busy={loading || undefined}>{children}</button>,
    AdminTableSkeleton: () => null,
    FilterToolbar: () => null,
    PagedDataTable: ({ columns, dataSource, placeholder }) => placeholder || <>{dataSource.map(row =>
        <div key={row.id}>{row.snapshot}{columns.find(column => column.key === 'actions').render(null, row)}</div>)}</>,
}));

const rows = [
    { id: 31, entityType: 'REVIEW', entityId: 7, snapshot: '검증 리뷰' },
    { id: 32, entityType: 'RESERVATION', entityId: 7, snapshot: '검증 예약' },
];
let client;
beforeEach(() => {
    vi.resetAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    fixture.get.mockResolvedValue({ content: rows, totalElements: 2 });
    render(<QueryClientProvider client={client}><TrashTab /></QueryClientProvider>);
});
afterEach(() => client.clear());

async function selectReview() {
    const [review, reservation] = await screen.findAllByRole('button', { name: '복구' });
    fireEvent.click(review);
    return { review, reservation, dialog: fixture.confirm.mock.calls.at(-1)[0] };
}

it('휴지통이 갱신돼도 같은 유형과 번호의 행에만 복구 진행 상태를 유지해요', async () => {
    const pending = Promise.withResolvers();
    fixture.post.mockReturnValueOnce(pending.promise);
    const { review, reservation, dialog } = await selectReview();
    client.setQueryData(reviewKeys.mine(), ['합성']);
    act(() => { void dialog.onOk(); });
    await waitFor(() => expect(review).toHaveAttribute('aria-busy', 'true'));
    act(() => client.setQueryData([...adminKeys.trash(), '', 1], {
        items: [{ ...rows[0], snapshot: '갱신된 리뷰' }, rows[1]], totalElements: 2,
    }));
    await screen.findByText('갱신된 리뷰');
    expect(review).toHaveAttribute('aria-busy', 'true');
    expect(reservation).not.toHaveAttribute('aria-busy');
    expect(reservation).toBeDisabled();
    fixture.get.mockResolvedValue({ content: [rows[1]], totalElements: 1 });
    await act(async () => pending.resolve(null));
    await waitFor(() => expect(screen.queryByText('갱신된 리뷰')).toBeNull());
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/admin/trash/REVIEW/7/restore');
    expect(client.getQueryState(reviewKeys.mine()).isInvalidated).toBe(true);
    expect(reservation).toBeEnabled();
});

it('취소한 확인과 세션이 달라진 확인으로는 복구를 실행하지 않아요', async () => {
    const { dialog } = await selectReview();
    dialog.onCancel?.();
    await act(async () => { await dialog.onOk(); });
    expect(fixture.post).not.toHaveBeenCalled();
    const { dialog: again } = await selectReview();
    advanceSession();
    await act(async () => { await again.onOk(); });
    expect(fixture.post).not.toHaveBeenCalled();
});

it('동시에 확인한 복구는 한 번만 요청하고 실패하면 같은 확인에서 재시도해요', async () => {
    const pending = Promise.withResolvers();
    fixture.post.mockReturnValueOnce(pending.promise).mockResolvedValue(null);
    const { dialog, review } = await selectReview();
    let attempted;
    act(() => { attempted = Promise.allSettled([dialog.onOk(), dialog.onOk()]); });
    await waitFor(() => expect(review).toHaveAttribute('aria-busy', 'true'));
    expect(fixture.post).toHaveBeenCalledOnce();
    await act(async () => { pending.reject(new Error('일시 오류')); await attempted; });
    expect(fixture.message.error).toHaveBeenCalledOnce();
    await act(async () => { await dialog.onOk(); });
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.message.success).toHaveBeenCalledOnce();
});
