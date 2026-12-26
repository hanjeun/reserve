import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import FeedReportsPanel from './FeedReportsPanel';

const api = vi.hoisted(() => ({ reports: vi.fn(), comments: vi.fn(), audit: vi.fn() }));
vi.mock('../../services/feedService', () => ({ default: {
    config: async () => ({ enabled: true }), reports: api.reports, audit: api.audit,
} }));
vi.mock('../../services/feedInteractionService', () => ({ default: {
    config: async () => ({ enabled: true }), reports: api.comments,
} }));
vi.mock('../../services/storeNewsService', () => ({ default: { config: async () => ({ enabled: true }) } }));

function Location() {
    const { search } = useLocation();
    return <output aria-label="신고 목록 주소">{search}</output>;
}

beforeEach(() => {
    Object.values(api).forEach(read => read.mockReset().mockResolvedValue({ content: [], page: { totalElements: 41 } }));
});

it.each([
    ['reports', '피드·가게 소식 신고 필터', '접수', 'reportStatus', 'OPEN', 'reportPage'],
    ['comments', '댓글 신고 필터', '처리 완료', 'commentReportStatus', 'RESOLVED', 'commentReportPage'],
    ['audit', '처리 기록 필터', '게시물 숨김', 'reportAuditAction', 'POST_HIDDEN', 'reportAuditPage'],
])('%s 필터는 해당 목록의 조건과 페이지만 바꿔요', async (mode, label, option, field, value, page) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const url = `/admin?tab=reports&queueType=FEED&reportMode=${mode}&${page}=2`;
    const view = render(<MemoryRouter initialEntries={[url]}><QueryClientProvider client={client}>
        <ConfigProvider theme={{ token: { motion: false } }}><AntApp><FeedReportsPanel /><Location /></AntApp></ConfigProvider>
    </QueryClientProvider></MemoryRouter>);
    try {
        await waitFor(() => expect(api[mode]).toHaveBeenCalledWith(expect.objectContaining({ page: 1 }), expect.any(AbortSignal)));
        fireEvent.click(await screen.findByRole('button', { name: label }));
        fireEvent.click(await screen.findByRole('radio', { name: option }));
        expect(api[mode]).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        await waitFor(() => expect(api[mode]).toHaveBeenLastCalledWith(
            { page: 0, size: 20, [mode === 'audit' ? 'action' : 'status']: value }, expect.any(AbortSignal),
        ));
        expect(api[mode]).toHaveBeenCalledTimes(2);
        for (const [name, read] of Object.entries(api)) if (name !== mode) expect(read).not.toHaveBeenCalled();
        const params = new URLSearchParams(screen.getByRole('status', { name: '신고 목록 주소' }).textContent);
        expect(Object.fromEntries(params)).toEqual({ tab: 'reports', queueType: 'FEED', reportMode: mode, [field]: value, [page]: '1' });
    } finally {
        view.unmount();
        client.clear();
    }
});
