import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MembersTab from './MembersTab';
import StoresAdminTab from './StoresAdminTab';
import { API_ENDPOINTS } from '../../constants';

const fixture = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), message: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../api/axios', () => ({ default: fixture }));
vi.mock('../../hooks', () => ({
    useMessage: () => ({ message: fixture.message }),
    useQueryParamsState: defaults => [defaults, vi.fn()],
}));
vi.mock('../common', () => ({
    Button: ({ children, onClick, disabled }) => <button onClick={onClick} disabled={disabled}>{children}</button>,
    AdminTableSkeleton: () => null,
    FilterToolbar: () => null,
    FormTextArea: ({ value, onChange, disabled }) => <textarea value={value} onChange={onChange} disabled={disabled} />,
    PagedDataTable: ({ columns, dataSource, placeholder }) => placeholder || <>{dataSource.map(row => <div key={row.id}>
        {columns.find(column => column.key === 'actions').render(null, row)}
    </div>)}</>,
}));

let client;
beforeEach(() => {
    vi.resetAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    fixture.get.mockResolvedValue({ content: [{ id: 91, name: '합성 대상', status: 'ACTIVE', role: 'USER' }], page: { totalElements: 1 } });
});
afterEach(() => client.clear());

it.each([
    ['정지', '정지 적용', 'MEMBER_SUSPEND', MembersTab],
    ['영구정지', '영구 정지', 'MEMBER_BAN', MembersTab],
    ['영업정지', '영업정지 적용', 'STORE_SUSPEND', StoresAdminTab],
    ['영구폐업', '영구 폐업', 'STORE_BAN', StoresAdminTab],
])('%s 처리 중에는 입력과 중복 클릭을 막고 실패 후 같은 값으로 다시 시도해요', async (action, confirm, endpoint, Tab) => {
    const request = Promise.withResolvers();
    fixture.post.mockReturnValueOnce(request.promise).mockResolvedValueOnce(null);
    render(<ConfigProvider theme={{ token: { motion: false } }}><QueryClientProvider client={client}>
        <Tab />
    </QueryClientProvider></ConfigProvider>);
    const row = await screen.findByRole('button', { name: action });
    fireEvent.click(row);
    const dialog = within(await screen.findByRole('dialog'));
    const reason = dialog.getByRole('textbox');
    const submit = dialog.getByRole('button', { name: confirm });
    fireEvent.change(reason, { target: { value: '합성 사유' } });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(reason).toBeDisabled());
    expect(row).toBeDisabled();
    expect(dialog.getByRole('button', { name: '취소' })).toBeDisabled();
    const payload = endpoint.endsWith('SUSPEND') ? { reason: '합성 사유', days: '7' } : { reason: '합성 사유' };
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith(API_ENDPOINTS.ADMIN_MANAGE[endpoint](91), payload);
    await act(async () => request.reject(new Error('일시 오류')));
    await waitFor(() => expect(reason).toBeEnabled());
    expect(fixture.message.error).toHaveBeenCalledOnce();
    expect(reason).toHaveValue('합성 사유');
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.message.success).toHaveBeenCalledOnce();
    expect(row).toBeEnabled();
});
