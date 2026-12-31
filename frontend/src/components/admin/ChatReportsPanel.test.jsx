import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp, ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import ChatReportsPanel from './ChatReportsPanel';
import ChatRetentionModal from './ChatRetentionModal';
import WorkspaceNavigationProvider from '../layout/WorkspaceNavigationProvider';
import { chatService } from '../../services';
import chatRetentionService from '../../services/chatRetentionService';

vi.mock('../../services/chatRetentionService', () => ({ default: { get: vi.fn(), update: vi.fn() } }));

vi.mock('../../services', () => ({
    chatService: {
        listReports: vi.fn(),
        getReportContext: vi.fn(),
        reviewReport: vi.fn(),
    },
}));

const renderPanel = (Wrapper = React.Fragment) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/admin?tab=reports']}><ConfigProvider theme={{ token: { motion: false } }}>
                <AntApp><Wrapper><ChatReportsPanel /></Wrapper></AntApp>
            </ConfigProvider></MemoryRouter>
        </QueryClientProvider>,
    );
};

describe('ChatReportsPanel', () => {
    beforeEach(() => vi.clearAllMocks());

    it('renders a successful empty response as an empty report list without an error heading', async () => {
        chatService.listReports.mockResolvedValue(null);
        renderPanel();

        expect(await screen.findByText('해당 상태의 채팅 신고가 없어요.')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: '가게 대화 신고' })).not.toBeInTheDocument();
    });

    it('distinguishes a missing server route from an empty report list', async () => {
        chatService.listReports.mockRejectedValue(Object.assign(new Error('정보를 찾을 수 없어요.'), { status: 404 }));
        renderPanel();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('요청한 채팅 신고를 불러올 수 없어요. 잠시 후 다시 시도해주세요.');
        expect(screen.queryByText('해당 상태의 채팅 신고가 없어요.')).not.toBeInTheDocument();
    });

    it('keeps the count on the left and the status and refresh controls together on the right', async () => {
        const user = userEvent.setup();
        chatService.listReports.mockResolvedValue({ content: [], page: { number: 0, totalPages: 0, totalElements: 0 } });
        const { container } = renderPanel();

        const statusFilter = await screen.findByRole('button', { name: '채팅 신고 필터' });
        expect(statusFilter.querySelector('svg')).toBeInTheDocument();
        expect(statusFilter).toHaveAttribute('aria-description', '채팅 신고 상태 전체 상태');
        expect(container.querySelector('.reserve-management-toolbar-leading')).toHaveTextContent('0건');
        expect(container.querySelector('.reserve-management-toolbar-trailing')).toContainElement(statusFilter);
        expect(container.querySelector('.reserve-management-toolbar-trailing')).toContainElement(
            screen.getByRole('button', { name: '새로고침' }),
        );

        await user.click(statusFilter);
        const statuses = within(await screen.findByRole('radiogroup', { name: '채팅 신고 상태' }));
        expect(statuses.getByRole('radio', { name: '전체 상태' })).toBeChecked();
        await user.click(statuses.getByRole('radio', { name: '접수' }));
        expect(chatService.listReports).toHaveBeenLastCalledWith(0, undefined);
        await user.click(screen.getByRole('button', { name: '적용' }));
        await waitFor(() => expect(chatService.listReports).toHaveBeenLastCalledWith(0, 'OPEN'));
    });

    it('requires and sends an explicit resolution note', async () => {
        const user = userEvent.setup();
        chatService.listReports.mockResolvedValue({
            content: [{
                id: 5,
                revision: 0,
                roomId: 21,
                storeId: 31,
                storeName: '가게31',
                reporterRole: 'MEMBER',
                reason: 'SPAM',
                messageId: null,
                details: '반복 광고',
                status: 'OPEN',
                createdAt: '2026-09-12T22:00:00',
            }],
            page: { number: 0, totalPages: 1, totalElements: 1 },
        });
        chatService.reviewReport.mockResolvedValue({ id: 5, status: 'RESOLVED' });
        renderPanel();

        expect(await screen.findByText('가게31')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '처리' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByPlaceholderText('확인 내용과 조치 또는 기각 사유를 적어주세요'), '스팸 확인 후 경고');
        await user.click(within(dialog).getByRole('button', { name: '처리 저장' }));

        await waitFor(() => expect(chatService.reviewReport).toHaveBeenCalledWith(5, {
            status: 'RESOLVED',
            resolutionNote: '스팸 확인 후 경고',
            revision: 0,
        }));
    });

    it.each([575, 576])('loads report conversation context only when an admin asks to view it at %ipx', async width => {
        vi.stubGlobal('innerWidth', width);
        onTestFinished(() => vi.unstubAllGlobals());
        const user = userEvent.setup();
        chatService.listReports.mockResolvedValue({
            content: [{
                id: 9, storeName: '가게31', reporterRole: 'OWNER', reason: 'FRAUD',
                messageId: 90, details: '외부 결제 유도', status: 'OPEN', createdAt: '2026-09-12T22:00:00',
            }],
            page: { number: 0, totalPages: 1, totalElements: 1 },
        });
        chatService.getReportContext.mockResolvedValue({
            reportedMessage: { id: 90, senderRole: 'MEMBER', content: '외부 계좌로 보내세요' },
            recentMessages: [{ id: 90, senderRole: 'MEMBER', content: '외부 계좌로 보내세요' }],
        });
        renderPanel();

        await screen.findByText('가게31');
        expect(chatService.getReportContext).not.toHaveBeenCalled();
        const view = screen.getByRole('button', { name: '내용 보기' });
        if (width === 575) expect(view).toHaveClass('reserve-icon-tool');
        else expect(view).toHaveTextContent('내용 보기');
        expect(screen.getByRole('button', { name: '검토 시작' })).toBeDisabled();
        expect(screen.getByRole('button', { name: '보존 설정' })).toHaveTextContent('보존 설정');
        await user.click(view);

        await waitFor(() => expect(chatService.getReportContext).toHaveBeenCalledWith(9));
        expect(await screen.findAllByText('외부 계좌로 보내세요')).toHaveLength(2);
    });

    it('충돌 후 다시 불러온 처리 결과와 근거를 수정하지 않으면 닫을 때 다시 묻지 않아요', async () => {
        const user = userEvent.setup();
        const report = { id: 5, revision: 0, storeName: '가게31', reporterRole: 'MEMBER', reason: 'SPAM', status: 'OPEN' };
        chatService.listReports.mockResolvedValue({ content: [report], page: { number: 0, totalPages: 1, totalElements: 1 } });
        chatService.reviewReport.mockRejectedValueOnce({ status: 409 });
        let resolveReload;
        chatService.getReportContext.mockReturnValueOnce(new Promise(resolve => { resolveReload = resolve; }));
        renderPanel(WorkspaceNavigationProvider);
        await user.click(await screen.findByRole('button', { name: '처리' }));
        const dialog = within(await screen.findByRole('dialog'));
        await user.type(dialog.getByPlaceholderText('확인 내용과 조치 또는 기각 사유를 적어주세요'), '검토');
        await user.click(dialog.getByRole('button', { name: '처리 저장' }));
        await user.click(await dialog.findByRole('button', { name: '다시 불러오기' }));
        await user.click(await screen.findByRole('button', { name: '변경 버리고 다시 불러오기' }));
        expect(dialog.getByRole('button', { name: '다시 불러오기' })).toHaveAttribute('aria-busy', 'true');
        const save = dialog.getByRole('button', { name: '처리 저장' });
        expect(save).toBeDisabled();
        expect(save).not.toHaveAttribute('aria-busy');
        expect(dialog.getByRole('button', { name: '취소' })).toBeDisabled();
        resolveReload({ report: { ...report, revision: 1, status: 'DISMISSED', resolutionNote: '기존 근거' } });
        await dialog.findByDisplayValue('기존 근거');
        await waitFor(() => expect(screen.queryByRole('button', { name: '변경 버리고 다시 불러오기' })).not.toBeInTheDocument());
        await waitFor(() => expect(dialog.getByRole('button', { name: '취소' })).toBeEnabled());
        await user.click(dialog.getByRole('button', { name: '취소' }));
        await waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(0));
        expect(chatService.reviewReport).toHaveBeenCalledTimes(1);
    });

    it('파기 보류를 원래 값으로 되돌리면 저장 확인 없이 보존 설정을 닫아요', async () => {
        const user = userEvent.setup();
        const close = vi.fn();
        chatRetentionService.get.mockResolvedValue({ reportId: 9, revision: 0, category: 'GENERAL_REPORT', hold: false, note: '기존 근거' });
        render(<QueryClientProvider client={new QueryClient()}>
            <MemoryRouter initialEntries={['/admin?tab=reports']}><AntApp><WorkspaceNavigationProvider>
                <ChatRetentionModal reportId={9} onClose={close} />
            </WorkspaceNavigationProvider></AntApp></MemoryRouter>
        </QueryClientProvider>);
        const hold = await screen.findByRole('checkbox', { name: /파기를 보류해요/ });
        await user.click(hold);
        expect(hold).toBeChecked();
        await user.click(hold);
        await user.click(screen.getByRole('button', { name: '취소' }));
        expect(close).toHaveBeenCalledTimes(1);
        expect(chatRetentionService.update).not.toHaveBeenCalled();
    });

    it('requires a retention reason and writes only the selected report', async () => {
        const user = userEvent.setup();
        chatService.listReports.mockResolvedValue({
            content: [{ id: 9, storeName: '가게31', reporterRole: 'OWNER', reason: 'FRAUD',
                messageId: 90, details: '외부 결제 유도', status: 'RESOLVED', createdAt: '2026-09-12T22:00:00' }],
            page: { number: 0, totalPages: 1, totalElements: 1 },
        });
        chatRetentionService.get.mockResolvedValue({ reportId: 9, revision: 0, category: 'GENERAL_REPORT', hold: false, note: '' });
        chatRetentionService.update.mockResolvedValue({ reportId: 9 });
        renderPanel();
        await user.click(await screen.findByRole('button', { name: '보존 설정' }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByPlaceholderText('자료 분류 또는 파기 보류의 근거를 적어주세요');
        await user.click(within(dialog).getByRole('button', { name: '보존 설정 저장' }));
        expect(chatRetentionService.update).not.toHaveBeenCalled();
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('근거를 입력해주세요');
        await user.type(within(dialog).getByPlaceholderText('자료 분류 또는 파기 보류의 근거를 적어주세요'), '일반 신고 처리 완료');
        await user.click(within(dialog).getByRole('button', { name: '보존 설정 저장' }));
        await waitFor(() => expect(chatRetentionService.update).toHaveBeenCalledWith(9, {
            revision: 0, category: 'GENERAL_REPORT', hold: false, retentionBasisAt: null, note: '일반 신고 처리 완료',
        }));
    });
});
