import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WorkspaceNavigationProvider from './WorkspaceNavigationProvider';
import useWorkspaceDraftGuard from '../../hooks/useWorkspaceDraftGuard';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';

const messages = vi.hoisted(() => ({ confirm: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ confirm: messages.confirm,
    message: { info: messages.info, error: messages.error } }) }));

function Draft({ busy = false, allowUnload = false, onSave }) {
    const [text, setText] = useState('');
    const close = () => setText('');
    const requestClose = useWorkspaceDraftGuard({ dirty: Boolean(text), busy, allowUnload, onDiscard: close,
        onSave: onSave ? () => onSave(text) : undefined });
    const navigate = useWorkspaceNavigate();
    const location = useLocation();
    return <><input aria-label="작업 초안" value={text} onChange={event => setText(event.target.value)} />
        <button onClick={() => navigate('/business?tab=analytics&statisticsRange=90d#work')}>통계로</button>
        <button onClick={() => requestClose(close, { intent: 'close' })}>작성 닫기</button>
        <button onClick={() => navigate(-1)}>뒤로</button>
        <Link to="/admin?tab=feed-reports&reportMode=comments#review" state={{ source: 'saved-work' }}>신고로</Link>
        <output data-testid="location">{location.pathname}{location.search}{location.hash}</output>
        <output data-testid="state">{location.state?.source}</output></>;
}
function setup(busy = false, allowUnload = false, onSave) {
    return render(<BrowserRouter><WorkspaceNavigationProvider>
        <Draft busy={busy} allowUnload={allowUnload} onSave={onSave} />
    </WorkspaceNavigationProvider></BrowserRouter>);
}
const lastConfirmation = () => messages.confirm.mock.calls.at(-1)[0];

beforeEach(() => {
    window.history.replaceState({ idx: 0, key: 'workspace-start', usr: null }, '', '/business?tab=chat-intro');
    messages.confirm.mockReset().mockImplementation(() => ({ destroy: vi.fn() }));
    messages.info.mockReset();
    messages.error.mockReset();
});

describe('workspace user navigation and draft boundary', () => {
    it('keeps the draft and URL on cancel, then clears it and preserves query/hash on approval', async () => {
        const user = userEvent.setup(); setup();
        await user.type(screen.getByLabelText('작업 초안'), '작성 중');
        await user.click(screen.getByRole('button', { name: '통계로' }));
        expect(screen.getByTestId('location')).toHaveTextContent('/business?tab=chat-intro');
        await act(async () => lastConfirmation().onCancel());
        expect(screen.getByLabelText('작업 초안')).toHaveValue('작성 중');
        await user.click(screen.getByRole('button', { name: '통계로' }));
        await act(async () => lastConfirmation().onOk());
        expect(screen.getByTestId('location')).toHaveTextContent('/business?tab=analytics&statisticsRange=90d#work');
        expect(screen.getByLabelText('작업 초안')).toHaveValue('');
    });

    it('replays a guarded Link with its original state and does not ask twice', async () => {
        const user = userEvent.setup(); setup();
        await user.type(screen.getByLabelText('작업 초안'), '메모');
        await user.click(screen.getByRole('link', { name: '신고로' }));
        expect(messages.confirm).toHaveBeenCalledTimes(1);
        await act(async () => lastConfirmation().onOk());
        expect(screen.getByTestId('location')).toHaveTextContent('/admin?tab=feed-reports&reportMode=comments#review');
        expect(screen.getByTestId('state')).toHaveTextContent('saved-work');
        expect(messages.confirm).toHaveBeenCalledTimes(1);
    });

    it('stops guarding a confirmed modal close before its closed state renders', async () => {
        setup();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '작성 중' } });
        fireEvent.click(screen.getByRole('button', { name: '작성 닫기' }));
        await act(async () => {
            lastConfirmation().onOk();
            await Promise.resolve();
            fireEvent.click(screen.getByRole('button', { name: '통계로' }));
        });
        expect(messages.confirm).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('location')).toHaveTextContent('/business?tab=analytics&statisticsRange=90d#work');
        expect(screen.getByRole('textbox')).toHaveValue('');
    });

    it.each(['작성 닫기', '통계로'])('작성 취소는 %s 동작을 한 번만 실행하고 초안을 덮어쓰지 않아요', async actionName => {
        const save = vi.fn();
        const destroy = vi.fn();
        messages.confirm.mockReturnValueOnce({ destroy });
        setup(false, false, save);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '새로 입력한 내용' } });
        fireEvent.click(screen.getByRole('button', { name: actionName }));
        const confirmation = lastConfirmation();
        const footer = render(confirmation.footer(<span>기본 선택</span>));
        await userEvent.click(footer.getByRole('button', { name: '작성 취소' }));
        await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
        expect(save).not.toHaveBeenCalled();
        expect(destroy).toHaveBeenCalledOnce();
        expect(messages.confirm).toHaveBeenCalledOnce();
        expect(window.location.search).toContain(actionName === '통계로' ? 'tab=analytics' : 'tab=chat-intro');
    });

    it('waits for the saved draft before replaying navigation and keeps the draft on a write failure', async () => {
        let finish;
        const save = vi.fn().mockRejectedValueOnce(new Error('quota'))
            .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        setup(false, false, save);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '임시저장할 내용' } });
        fireEvent.click(screen.getByRole('link', { name: '신고로' }));
        expect(lastConfirmation().okText).toBe('임시저장하고 이동');
        await act(async () => lastConfirmation().onOk());
        expect(messages.error).toHaveBeenCalledOnce();
        expect(screen.getByRole('textbox')).toHaveValue('임시저장할 내용');
        expect(window.location.pathname).toBe('/business');
        fireEvent.click(screen.getByRole('link', { name: '신고로' }));
        await act(async () => lastConfirmation().onOk());
        expect(window.location.pathname).toBe('/business');
        await act(async () => finish());
        expect(save).toHaveBeenLastCalledWith('임시저장할 내용');
        expect(window.location.pathname).toBe('/admin');
        expect(screen.getByTestId('state')).toHaveTextContent('saved-work');
    });

    it('blocks menu-like navigation and reload while a save is pending', async () => {
        const user = userEvent.setup(); setup(true);
        await user.click(screen.getByRole('button', { name: '통계로' }));
        expect(messages.confirm).not.toHaveBeenCalled();
        expect(messages.info).toHaveBeenCalledTimes(1);
        expect(window.location.search).toBe('?tab=chat-intro');
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
    });

    it('keeps the BrowserRouter screen mounted through Back cancellation and replays after approval', async () => {
        const user = userEvent.setup(); setup();
        await user.click(screen.getByRole('button', { name: '통계로' }));
        await user.type(screen.getByLabelText('작업 초안'), '뒤로 가기 전 초안');
        await user.click(screen.getByRole('button', { name: '뒤로' }));
        await waitFor(() => expect(messages.confirm).toHaveBeenCalledTimes(1));
        expect(window.location.search).toBe('?tab=analytics&statisticsRange=90d');
        await act(async () => lastConfirmation().onCancel());
        expect(screen.getByLabelText('작업 초안')).toHaveValue('뒤로 가기 전 초안');
        await user.click(screen.getByRole('button', { name: '뒤로' }));
        await waitFor(() => expect(messages.confirm).toHaveBeenCalledTimes(2));
        await act(async () => lastConfirmation().onOk());
        await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/business?tab=chat-intro'));
        expect(screen.getByLabelText('작업 초안')).toHaveValue('');
    });

    it('allows a payment SDK document redirect while still blocking user menu navigation', async () => {
        const user = userEvent.setup(); setup(true, true);
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(false);
        await user.click(screen.getByRole('button', { name: '통계로' }));
        expect(window.location.search).toBe('?tab=chat-intro');
        expect(messages.info).toHaveBeenCalledTimes(1);
    });

    it('cancels a pending confirmation when the authenticated provider is unmounted', async () => {
        const view = setup();
        fireEvent.change(screen.getByLabelText('작업 초안'), { target: { value: '이전 계정 초안' } });
        fireEvent.click(screen.getByRole('button', { name: '통계로' }));
        const confirmation = lastConfirmation();
        view.unmount();
        await act(async () => confirmation.onOk());
        expect(window.location.search).toBe('?tab=chat-intro');
    });
});
