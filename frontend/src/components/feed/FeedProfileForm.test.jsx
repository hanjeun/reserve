import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp, ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import EditorDialog from '../common/EditorDialog';
import FeedProfileForm from './FeedProfileForm';

const calls = vi.hoisted(() => ({
    save: vi.fn(), saved: vi.fn(), close: vi.fn(), success: vi.fn(), error: vi.fn(), refresh: vi.fn(),
}));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: calls }) }));
vi.mock('../../services/feedService', () => ({ default: { saveProfile: calls.save } }));
vi.mock('../../store/useAuthStore', () => ({
    default: { getState: () => ({ checkAuth: calls.refresh }), subscribe: () => () => {} },
}));
vi.mock('../../hooks/feedQueries', () => ({
    feedKeys: { profile: () => ['feed', 'me', 'profile'] }, invalidateFeed: vi.fn(),
}));

const original = { nickname: '이전 이름', bio: null, visibility: 'PRIVATE', editVersion: 'a'.repeat(64) };
const button = () => screen.getByRole('button', { name: '저장', exact: true });
const change = value => fireEvent.change(screen.getByLabelText('공개 닉네임'), { target: { value } });

function show(profile) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
    return render(<QueryClientProvider client={client}><ConfigProvider theme={{ token: { motion: false } }}><AntApp>
        <EditorDialog open title="프로필" onClose={calls.close}>
            <FeedProfileForm open profile={profile} onClose={calls.close} onSaved={calls.saved} />
        </EditorDialog>
    </AntApp></ConfigProvider></QueryClientProvider>);
}

beforeEach(() => vi.clearAllMocks());

it('skips normalized and reverted edits, then keeps the confirmed version for another edit', async () => {
    const saved = { ...original, nickname: '새 이름', editVersion: 'b'.repeat(64) };
    const pending = Promise.withResolvers();
    calls.save.mockReturnValueOnce(pending.promise);
    show(original);
    expect(button()).toBeDisabled();
    change('새 이름');
    expect(button()).toBeEnabled();
    change('  이전 이름  ');
    fireEvent.change(screen.getByLabelText('프로필 소개'), { target: { value: ' ' } });
    expect(button()).toBeDisabled();
    fireEvent.click(button());
    expect(calls.save).not.toHaveBeenCalled();
    expect(calls.success).not.toHaveBeenCalled();
    change(' 새 이름 ');
    fireEvent.click(button());
    fireEvent.click(button());
    await waitFor(() => expect(calls.save).toHaveBeenCalledExactlyOnceWith({
        nickname: '새 이름', bio: '', visibility: 'PRIVATE', resetPhoto: false, expectedVersion: original.editVersion,
    }, undefined));
    await act(async () => pending.resolve(saved));
    await waitFor(() => expect(calls.saved).toHaveBeenCalledExactlyOnceWith(saved));
    expect(calls.success).toHaveBeenCalledOnce();
    expect(button()).toBeDisabled();
    change('이전 이름');
    calls.save.mockRejectedValueOnce(new Error('저장 실패'));
    fireEvent.click(button());
    await waitFor(() => expect(calls.error).toHaveBeenCalledOnce());
    expect(calls.save).toHaveBeenLastCalledWith(expect.objectContaining({ expectedVersion: saved.editVersion }), undefined);
    expect(calls.success).toHaveBeenCalledOnce();
    await waitFor(() => expect(button()).toBeEnabled());
});

it('keeps the first-writing path available when the account has no profile', async () => {
    calls.save.mockResolvedValueOnce(original);
    show(undefined);
    const create = screen.getByRole('button', { name: '저장하고 작성하기' });
    change(original.nickname);
    fireEvent.click(create);
    await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
    expect(calls.save).toHaveBeenCalledExactlyOnceWith({
        nickname: original.nickname, bio: '', visibility: 'PRIVATE', resetPhoto: false, expectedVersion: 'new',
    }, undefined);
});
