import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import EditorDialog from '../common/EditorDialog';
import WorkspaceNavigationProvider from '../layout/WorkspaceNavigationProvider';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import StoreNewsComposer from './StoreNewsComposer';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ confirm, message: {} }) }));

const stores = [{ id: 1, name: '테스트 가게' }];
const config = { imageEnabled: true, benefitApprovalEnabled: true };

function Workspace() {
    const [open, setOpen] = useState(true);
    const navigate = useWorkspaceNavigate();
    const { search } = useLocation();
    const close = () => setOpen(false);
    return <>
        <button type="button" onClick={() => navigate('/business?tab=analytics')}>통계 · 분석</button>
        <output>{search}</output>
        <EditorDialog open={open} title="가게 소식 작성" onClose={close}>
            <StoreNewsComposer open={open} stores={stores} config={config} onClose={close} onSaved={close} />
        </EditorDialog>
    </>;
}

it('clears the navigation guard as soon as unsaved store news is discarded', async () => {
    window.history.replaceState({ idx: 0 }, '', '/business?tab=news');
    render(<QueryClientProvider client={new QueryClient()}>
        <BrowserRouter><WorkspaceNavigationProvider><Workspace /></WorkspaceNavigationProvider></BrowserRouter>
    </QueryClientProvider>);

    fireEvent.change(await screen.findByRole('textbox', { name: '가게 소식 제목' }), { target: { value: '새 가게 소식' } });
    expect(screen.getByText('혜택 사진', { selector: 'label' })).toHaveClass('ant-form-item-required');
    expect(screen.queryByText('필수', { exact: true })).not.toBeInTheDocument();
    const analytics = screen.getByRole('button', { name: '통계 · 분석', hidden: true });
    fireEvent.click(analytics);
    expect(confirm.mock.lastCall[0].title).toBe('작성 중인 내용이 있어요');
    await act(async () => confirm.mock.lastCall[0].onCancel());
    expect(screen.getByRole('textbox', { name: '가게 소식 제목' })).toHaveValue('새 가게 소식');

    fireEvent.click(screen.getByRole('button', { name: '닫기', exact: true }));
    expect(confirm.mock.lastCall[0].okText).toBe('저장하지 않고 닫기');
    const discard = confirm.mock.lastCall[0].onOk;
    act(() => {
        discard();
        fireEvent.click(analytics);
    });

    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByText('?tab=analytics')).toBeInTheDocument();
});
