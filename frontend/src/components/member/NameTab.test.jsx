import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import useAuthStore from '../../store/useAuthStore';
import NameTab from './NameTab';

const calls = vi.hoisted(() => ({
    message: { success: vi.fn(), error: vi.fn() },
    updateMember: vi.fn(),
}));
vi.mock('../../hooks', () => ({ useMessage: () => ({ message: calls.message }) }));
vi.mock('../../services', () => ({ memberService: { updateMember: calls.updateMember } }));

const account = { id: 12, role: 'USER', name: '처음 이름', status: 'ACTIVE', email: 'member@example.test', termsAgreed: true };
const submit = () => screen.getByRole('button', { name: '저장' });
const input = () => screen.getByPlaceholderText('새 이름');
const edit = value => fireEvent.change(input(), { target: { value } });

function Settings() {
    const user = useAuthStore(state => state.user);
    return <NameTab user={user} />;
}

beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().login(account);
});

it('does not save or announce unchanged names before loading, after trimming, or on direct form submission', async () => {
    const { rerender } = render(<NameTab user={null} />);
    expect(submit()).toBeDisabled();
    rerender(<NameTab user={account} />);
    expect(submit()).toBeDisabled();
    edit('다음 이름');
    expect(submit()).toBeEnabled();
    edit('  처음 이름  ');
    expect(submit()).toBeDisabled();
    await act(async () => { fireEvent.submit(input().form); });
    expect(calls.updateMember).not.toHaveBeenCalled();
    expect(calls.message.success).not.toHaveBeenCalled();
});

it('validates the trimmed name and lets the user retry without sending twice or losing the draft', async () => {
    const pending = Promise.withResolvers();
    calls.updateMember.mockRejectedValueOnce(new Error('저장 실패')).mockReturnValueOnce(pending.promise);
    render(<Settings />);
    edit(' 가 ');
    fireEvent.click(submit());
    expect(await screen.findByText('2~20자 사이로 입력해주세요')).toBeInTheDocument();
    expect(calls.updateMember).not.toHaveBeenCalled();
    edit('  새 이름  ');
    fireEvent.click(submit());
    await waitFor(() => expect(calls.message.error).toHaveBeenCalledOnce());
    expect(input()).toHaveValue('  새 이름  ');
    expect(calls.message.success).not.toHaveBeenCalled();
    fireEvent.click(submit());
    await waitFor(() => expect(calls.updateMember).toHaveBeenCalledTimes(2));
    await act(async () => { fireEvent.submit(input().form); });
    expect(calls.updateMember).toHaveBeenCalledTimes(2);
    expect(calls.updateMember).toHaveBeenLastCalledWith(account.id, { name: '새 이름' });
    await act(async () => pending.resolve({ ...account, name: '새 이름' }));
    expect(calls.message.success).toHaveBeenCalledOnce();
    expect(input()).toHaveValue('새 이름');
    expect(submit()).toBeDisabled();
});
