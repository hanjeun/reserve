import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PublicProfileTab from './PublicProfileTab';

const state = vi.hoisted(() => ({ profile: {}, save: vi.fn() }));
vi.mock('../../hooks/feedQueries', () => ({
    useFeedProfile: () => state.profile,
}));
vi.mock('../../hooks/useSaveFeedProfile', () => ({
    default: onSaved => ({ isPending: false, mutateAsync: async values => {
        const saved = await state.save(values);
        if (saved?.nickname) onSaved(saved);
    } }),
}));
vi.mock('../../api/sessionScope', () => ({ currentSession: () => ({ epoch: 1 }) }));
vi.mock('../../store/useAuthStore', () => ({
    default: selector => selector({ user: { id: 7 }, sessionRevision: 1 }),
}));
vi.mock('../../utils/feedCommentProfileNavigation', () => ({ readFeedCommentForProfile: () => null }));
vi.mock('../common', () => ({
    Button: ({ children, htmlType, disabled }) => <button type={htmlType} disabled={disabled}>{children}</button>,
    DataState: ({ title, onRetry }) => <div><p>{title}</p><button onClick={onRetry}>다시 불러오기</button></div>,
}));
vi.mock('../common/IconTool', () => ({ default: ({ label, to, disabled, onClick }) => to && !disabled
    ? <a href={to} aria-label={label}>{label}</a> : <button type="button" disabled={disabled} onClick={onClick}>{label}</button> }));
vi.mock('../common/FormSelect', () => ({ default: ({ options, value, onChange, ...props }) => <select
    {...props} value={value} onChange={event => onChange(event.target.value)}>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
</select> }));
vi.mock('../feed/FeedProfileFields', async () => {
    const { Form, Input } = await import('antd');
    return { default: ({ avatarField, nicknameTool }) => <>
        {avatarField}
        <Form.Item name="nickname" label="공개 닉네임"><Input suffix={nicknameTool} /></Form.Item>
        <Form.Item name="bio" label="소개"><Input /></Form.Item>
        <Form.Item name="visibility" label="프로필 공개 범위">
            <select><option value="PRIVATE">나만 보기</option><option value="MEMBERS">로그인한 회원만</option></select>
        </Form.Item>
    </> };
});
vi.mock('../common/ProfilePhotoPicker', () => ({
    default: ({ src, onSelect }) => <>
        <button type="button" onClick={() => {
            onSelect(new File(['selected'], 'avatar.png', { type: 'image/png' }));
        }}>사진 선택</button>
        {src && <img src={src} alt="선택한 사진" />}
    </>,
}));

const view = () => <MemoryRouter><PublicProfileTab /></MemoryRouter>;
const submit = () => screen.getByRole('button', { name: '저장', exact: true });
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
    state.profile = { data: { nickname: '기존 이름', bio: '', avatarSource: 'ACCOUNT' }, refetch: vi.fn() };
    state.save.mockReset().mockResolvedValue({});
    vi.stubGlobal('URL', class extends URL {
        static createObjectURL() { return `blob:${window.location.origin}/selected-avatar`; }
        static revokeObjectURL() {}
    });
});

describe('public profile background read preservation', () => {
    it('skips untouched, normalized and reverted values including inherited audiences and direct messages', async () => {
        state.profile.data = { ...state.profile.data, bio: null, activityVisibility: { comments: null }, acceptsDirectMessages: false };
        const { rerender } = render(view());
        expect(submit()).toBeDisabled();
        fireEvent.change(screen.getByLabelText('공개 닉네임'), { target: { value: '  기존 이름  ' } });
        fireEvent.change(screen.getByLabelText('소개'), { target: { value: ' ' } });
        expect(submit()).toBeDisabled();
        for (const [label, next, original] of [
            ['프로필 공개 범위', 'MEMBERS', 'PRIVATE'], ['댓글 공개 범위', 'MEMBERS', 'INHERIT'],
        ]) {
            fireEvent.change(screen.getByLabelText(label), { target: { value: next } });
            expect(submit()).toBeEnabled();
            fireEvent.change(screen.getByLabelText(label), { target: { value: original } });
            expect(submit()).toBeDisabled();
        }
        const direct = screen.getByRole('switch', { name: '새 메시지 받기' });
        fireEvent.click(direct);
        expect(submit()).toBeEnabled();
        fireEvent.click(direct);
        state.profile.data = { ...state.profile.data, nickname: '다른 곳에서 변경' };
        rerender(view());
        expect(submit()).toBeDisabled();
        await act(async () => { fireEvent.submit(submit().form); });
        expect(state.save).not.toHaveBeenCalled();
    });

    it('distinguishes cancelling a photo from actually resetting it', async () => {
        state.profile.data = { ...state.profile.data, avatarSource: 'CUSTOM', avatarUrl: '/images/profile.png' };
        render(view());
        const pick = name => fireEvent.click(screen.getByRole('button', { name }));
        for (const action of ['사진 선택', '기본 이미지로 변경']) {
            pick(action);
            expect(submit()).toBeEnabled();
            pick('사진 변경 취소');
            expect(submit()).toBeDisabled();
        }
        expect(state.save).not.toHaveBeenCalled();
        pick('기본 이미지로 변경');
        fireEvent.click(submit());
        await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            resetPhoto: true, avatarFile: undefined,
        })));
    });

    it('keeps a failed draft, locks duplicate submissions, and compares the next edit to the saved response', async () => {
        const version = 'b'.repeat(64);
        const pending = Promise.withResolvers();
        state.save.mockRejectedValueOnce(new Error('저장 실패')).mockReturnValueOnce(pending.promise);
        render(view());
        const input = screen.getByLabelText('소개');
        fireEvent.change(input, { target: { value: '수정한 소개' } });
        fireEvent.click(submit());
        await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
        expect(input).toHaveValue('수정한 소개');
        fireEvent.click(submit());
        await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
        await act(async () => { fireEvent.submit(submit().form); });
        expect(state.save).toHaveBeenCalledTimes(2);
        await act(async () => pending.resolve({ ...state.profile.data, bio: '저장된 소개', editVersion: version }));
        expect(input).toHaveValue('저장된 소개');
        expect(submit()).toBeDisabled();
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.click(submit());
        await waitFor(() => expect(state.save).toHaveBeenLastCalledWith(expect.objectContaining({ bio: '', expectedVersion: version })));
    });

    it('places the existing profile link in the photo title row', () => {
        const publicId = '11111111-1111-4111-8111-111111111111';
        state.profile.data = { ...state.profile.data, publicId };
        render(view());
        const link = screen.getByRole('link', { name: '내 프로필 보기' });
        expect(link).toHaveAttribute('href', '/profile/' + publicId);
        expect(link.closest('.ant-form-item-label')).toHaveTextContent('프로필 사진');
        expect(link.closest('.reserve-account-public-profile-avatar')).not.toBeNull();
        expect(link.closest('.reserve-account-public-profile-actions')).toBeNull();
    });

    it('does not render a profile link for a missing or invalid public address', () => {
        state.profile.data = { ...state.profile.data, publicId: 'undefined' };
        render(view());
        expect(screen.queryByRole('link', { name: '내 프로필 보기' })).toBeNull();
    });

    it('retains the actual editor values and selected photo after a transient profile failure', () => {
        const { rerender } = render(view());
        fireEvent.change(screen.getByLabelText('공개 닉네임'), { target: { value: '작성 중 이름' } });
        fireEvent.change(screen.getByLabelText('소개'), { target: { value: '작성 중 소개' } });
        fireEvent.click(screen.getByRole('button', { name: '사진 선택' }));
        state.profile = { ...state.profile, isError: true, error: { status: 503 } };
        rerender(view());
        expect(screen.getByLabelText('공개 닉네임')).toHaveValue('작성 중 이름');
        expect(screen.getByLabelText('소개')).toHaveValue('작성 중 소개');
        expect(screen.getByAltText('선택한 사진')).toHaveAttribute('src', `blob:${window.location.origin}/selected-avatar`);
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(state.profile.refetch).toHaveBeenCalledOnce();
    });

    it('retains an editor initialized without a public profile when a background read fails', () => {
        state.profile.data = null;
        const { rerender } = render(view());
        fireEvent.change(screen.getByLabelText('공개 닉네임'), { target: { value: '첫 닉네임' } });
        state.profile = { ...state.profile, isError: true, error: { status: 502 } };
        rerender(view());
        expect(screen.getByLabelText('공개 닉네임')).toHaveValue('첫 닉네임');
    });

    it('keeps the original version while the profile updates behind an edited form', async () => {
        const initial = 'a'.repeat(64);
        state.profile.data = { ...state.profile.data, editVersion: initial };
        const { rerender } = render(view());
        fireEvent.change(screen.getByLabelText('공개 닉네임'), { target: { value: '작성 중 이름' } });
        state.profile.data = { ...state.profile.data, editVersion: 'b'.repeat(64), nickname: '서버 변경' };
        rerender(view());
        fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
        await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            nickname: '작성 중 이름', expectedVersion: initial,
        })));
    });

    it('submits the photo and selected visibility from the same form', async () => {
        render(view());
        expect(screen.getByLabelText('프로필 공개 범위')).toHaveValue('PRIVATE');
        fireEvent.change(screen.getByLabelText('프로필 공개 범위'), { target: { value: 'MEMBERS' } });
        fireEvent.click(screen.getByRole('button', { name: '사진 선택' }));
        fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
        await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            visibility: 'MEMBERS', nickname: '기존 이름', avatarFile: expect.any(File), resetPhoto: false, session: 1,
        })));
    });

    it('omits optional controls and fields after the server stops supplying them', async () => {
        state.profile.data = { ...state.profile.data, activityVisibility: { posts: 'PUBLIC' }, acceptsDirectMessages: true };
        const { rerender } = render(view());
        expect(screen.getByRole('switch', { name: '새 메시지 받기' })).toBeChecked();
        state.profile.data = { ...state.profile.data, activityVisibility: null, acceptsDirectMessages: null };
        rerender(view());
        expect(screen.queryByRole('switch', { name: '새 메시지 받기' })).toBeNull();
        expect(screen.queryByLabelText('게시물 공개 범위')).toBeNull();
        expect(submit()).toBeDisabled();
        fireEvent.change(screen.getByLabelText('소개'), { target: { value: '새 소개' } });
        fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
        await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
        const [saved] = state.save.mock.calls[0];
        expect(saved).not.toHaveProperty('activityVisibility');
        expect(saved).not.toHaveProperty('acceptsDirectMessages');
    });

    it('edits each activity audience with an explicit inherit choice', async () => {
        state.profile.data = { ...state.profile.data, visibility: 'MEMBERS', activityVisibility: { posts: 'PRIVATE', reviews: 'MEMBERS' } };
        render(view());
        expect(screen.getByLabelText('게시물 공개 범위')).toHaveValue('PRIVATE');
        expect(screen.getByLabelText('댓글 공개 범위')).toHaveValue('INHERIT');
        fireEvent.change(screen.getByLabelText('댓글 공개 범위'), { target: { value: 'MEMBERS' } });
        fireEvent.change(screen.getByLabelText('리뷰 공개 범위'), { target: { value: 'INHERIT' } });
        fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
        await waitFor(() => expect(state.save).toHaveBeenCalledWith(expect.objectContaining({
            activityVisibility: { posts: 'PRIVATE', comments: 'MEMBERS', stores: 'INHERIT', reviews: 'INHERIT' },
        })));
    });

    it('changes the public nickname suggestion without saving or changing the visibility', async () => {
        render(view());
        const nickname = screen.getByLabelText('공개 닉네임');
        const suggest = screen.getByRole('button', { name: '랜덤 닉네임' });
        fireEvent.click(suggest);
        const first = nickname.value;
        expect(first).not.toBe('기존 이름');
        expect(first.length).toBeGreaterThan(0);
        fireEvent.click(suggest);
        expect(nickname.value).not.toBe(first);
        expect(screen.getByLabelText('프로필 공개 범위')).toHaveValue('PRIVATE');
        expect(state.save).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
        await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nickname: nickname.value, visibility: 'PRIVATE' })));
    });

    it('hides cached profile data after access is denied', () => {
        const { rerender } = render(view());
        state.profile = { ...state.profile, isError: true, error: { status: 403 } };
        rerender(view());
        expect(screen.queryByLabelText('공개 닉네임')).toBeNull();
        expect(screen.getByText('프로필을 불러오지 못했어요.')).toBeInTheDocument();
    });
});
