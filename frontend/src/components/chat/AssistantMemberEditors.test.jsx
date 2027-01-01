import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { photoFixture } from '../../services/fixtures/publicPhoto';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantMemberTask from './AssistantMemberTask';

const calls = vi.hoisted(() => ({
    revision: 3, confirm: vi.fn(), destroy: vi.fn(), checkAuth: vi.fn(), navigate: vi.fn(),
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => {
    const read = () => ({ sessionRevision: calls.revision, user: { id: 7, role: 'ADMIN', termsAgreed: true },
        isLoggedIn: true, checkAuth: calls.checkAuth });
    return { default: Object.assign(pick => pick(read()), { getState: read, subscribe: () => () => {} }) };
});
vi.mock('../../hooks/useMessage', () => ({ default: () => calls }));

const profile = { publicId: 'd4cdad7b-d487-42ef-bbf6-a8d3ddbdce00', nickname: '모의 이름', bio: '소개',
    mine: true, visibility: 'MEMBERS', acceptsDirectMessages: false, useAccountAvatar: true, editVersion: 'a'.repeat(64),
    activityVisibility: { posts: null, stores: 'MEMBERS', comments: 'PRIVATE', reviews: 'PRIVATE' } };
const booking = { id: 21, memberId: 7, storeId: 20, storeName: '테스트 공방', status: 'COMPLETED',
    storePublicId: 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5', reservationDate: '2030-01-01',
    reservationTime: '10:00:00', guestCount: 2, reviewWritten: false, reviewId: null };
const past = { ...booking, id: 22, reviewWritten: true, reviewId: 32 };
const saved = { id: 32, memberId: 7, reservationId: 22, storeId: 20, storePublicId: booking.storePublicId,
    mine: true, title: '기존 리뷰', content: '다시 방문하고 싶은 곳이에요.', rating: 4, authorAlias: '익명', photos: [], editVersion: 'b'.repeat(64) };
const updated = { ...saved, title: '모의 제목', content: '정성스럽게 안내해 주셨어요.', rating: 5 };
const created = { ...updated, id: 31, reservationId: 21 };
let freshProfile, review, writeAllowed;
beforeEach(() => {
    vi.clearAllMocks();
    calls.revision = 3;
    freshProfile = profile;
    review = saved;
    writeAllowed = true;
    calls.confirm.mockReturnValue({ destroy: calls.destroy });
    api.get.mockImplementation(async path => {
        if (path === '/api/reservations/my/page') return {
            content: [booking, past, { ...booking, id: 90, status: 'PENDING' }, { ...past, id: 91, memberId: 8 }],
            page: { totalPages: 1 },
        };
        if (path === '/api/reservations/21') return booking;
        if (path === '/api/reservations/22') return { ...past, reviewId: null };
        if (path === '/api/reviews/can-write/21') return { canWrite: writeAllowed };
        if (path === '/api/reviews/reservation/22') return review;
        if (path === '/api/feed/me/profile') return freshProfile;
        throw new Error('Unexpected read ' + path);
    });
    api.post.mockResolvedValue(created);
    api.put.mockResolvedValue(updated);
    api.delete.mockResolvedValue(null);
    vi.stubGlobal('URL', class extends URL {
        static createObjectURL() { return 'blob:mock-image'; }
        static revokeObjectURL() {}
    });
});
afterEach(() => vi.unstubAllGlobals());

function show(command) {
    const { task } = planAssistantTask(command, { turns: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const view = render(<QueryClientProvider client={client}><MemoryRouter>
        <AssistantMemberTask kind={task.kind} task={task} memberId={7} revision={3} onNavigate={calls.navigate} />
    </MemoryRouter></QueryClientProvider>);
    return { ...view, task, client, invalidate };
}
const button = name => screen.getByRole('button', { name });
const choose = async label => fireEvent.click(await screen.findByRole('button', { name: label }));
const edit = (field, value) => fireEvent.change(screen.getByRole('textbox', { name: field }), { target: { value } });
const modal = async (count = 1) => {
    await waitFor(() => expect(calls.confirm).toHaveBeenCalledTimes(count));
    return calls.confirm.mock.calls.at(-1)[0];
};
const approve = async dialog => act(async () => { dialog.onOk(); dialog.onOk(); });
const noWrite = () => {
    expect(api.put).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
};
function fillReview(form) {
    fireEvent.click(within(form).getAllByRole('radio')[4]);
    edit('리뷰 제목', updated.title);
    edit('리뷰 내용', updated.content);
}

it.each([
    ['대화에서 작성', '취소', false],
    ['대화에서 수정', '취소', false],
    ['리뷰 삭제', '목록으로', false],
    ['리뷰 삭제', '목록으로', true],
])('returns focus and animates only the review list after %s → %s (reduced %s)', async (action, back, reduced) => {
    const match = window.matchMedia;
    const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => query.includes('prefers-reduced-motion')
        ? { matches: reduced, addEventListener() {}, removeEventListener() {} } : match.call(window, query));
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    const animations = [];
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(frames) {
        animations.push({ target: this, frames });
        return { cancel() {} };
    } });
    try {
        show('리뷰 관리');
        const opener = await screen.findByRole('button', { name: action });
        const returns = () => animations.filter(({ target }) => target.contains(opener));
        opener.focus();
        fireEvent.click(opener);
        const close = await screen.findByRole('button', { name: back });
        expect(opener).not.toBeVisible();
        expect(returns()).toHaveLength(0);
        fireEvent.click(close);
        expect(opener).toBeVisible();
        expect(opener).toHaveFocus();
        expect(returns()).toHaveLength(reduced ? 0 : 1);
        if (!reduced) expect(returns()[0].frames[0].transform).toBe('translateX(-12px)');
        expect(api.get.mock.calls.filter(([url]) => url === '/api/reservations/my/page')).toHaveLength(1);
        expect(calls.confirm).not.toHaveBeenCalled();
        noWrite();
    } finally {
        media.mockRestore();
        if (previous) Object.defineProperty(HTMLElement.prototype, 'animate', previous);
        else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
});

it('uses the full review editor, validates before confirmation, and preserves a declined draft', async () => {
    show('리뷰 작성');
    await choose('대화에서 작성');
    const form = await screen.findByRole('form', { name: '리뷰 작성' });
    fireEvent.submit(form);
    expect(await screen.findByText('별점을 선택해주세요.')).toBeInTheDocument();
    expect(screen.getByText('내용을 10자 이상 입력해주세요.')).toBeInTheDocument();
    expect(calls.confirm).not.toHaveBeenCalled();
    fillReview(form);
    fireEvent.submit(form);
    fireEvent.submit(form);
    const first = await modal();
    noWrite();
    await act(async () => first.onCancel());
    noWrite();
    expect(screen.getByRole('textbox', { name: '리뷰 내용' })).toHaveValue(updated.content);
});

it('submits approved anonymous review photos once', async () => {
    const { invalidate } = show('리뷰 작성');
    await choose('대화에서 작성');
    const form = await screen.findByRole('form', { name: '리뷰 작성' });
    fillReview(form);
    const file = new File([photoFixture()], 'mock.png', { type: 'image/png' });
    fireEvent.change(form.querySelector('input[type="file"]'), { target: { files: [file] } });
    await waitFor(() => expect(form.querySelectorAll('.ant-upload-list-item-container')).toHaveLength(1));
    api.post.mockResolvedValueOnce({ ...created, photos: [{ id: 77 }] });
    fireEvent.submit(form);
    const second = await modal();
    expect(second.title).toBe('리뷰를 등록할까요?');
    noWrite();
    await approve(second);
    await waitFor(() => expect(calls.message.success).toHaveBeenCalledOnce());
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/reviews', expect.any(FormData));
    const body = api.post.mock.calls[0][1];
    expect(body.get('photos').name).toBe('mock.png');
    expect(body.get('photos').size).toBe(file.size);
    const json = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(JSON.parse(reader.result));
        reader.readAsText(body.get('review'));
    });
    expect(json).toEqual({ reservationId: 21, rating: 5, title: updated.title, content: updated.content, authorAlias: '익명' });
    expect(api.get.mock.calls.filter(([url]) => url === '/api/reviews/can-write/21')).toHaveLength(2);
    expect(api.get.mock.calls.every(([url]) => !url.includes('/api/ai'))).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['reservations', 'my'] });
});

it('uses the existing account switch and only edits the selected review', async () => {
    show('리뷰 수정');
    await choose('대화에서 수정');
    const form = await screen.findByRole('form', { name: '리뷰 수정' });
    expect(screen.queryByRole('button', { name: '리뷰 삭제' })).toBeNull();
    fillReview(form);
    fireEvent.click(screen.getByRole('checkbox', { name: '내 계정으로 작성' }));
    api.put.mockResolvedValueOnce({ ...updated, authorAlias: null });
    fireEvent.submit(form);
    const dialog = await modal();
    noWrite();
    await approve(dialog);
    await waitFor(() => expect(calls.message.success).toHaveBeenCalledOnce());
    expect(api.put).toHaveBeenCalledExactlyOnceWith('/api/reviews/32', {
        title: updated.title, content: updated.content, rating: 5, authorAlias: '', expectedVersion: saved.editVersion,
    });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
});

it('requires an irreversible deletion warning for the exact review', async () => {
    show('리뷰 삭제');
    await choose('리뷰 삭제');
    await screen.findByText(saved.content);
    fireEvent.click(button('리뷰 삭제'));
    const dialog = await modal();
    noWrite();
    expect(dialog.okButtonProps.danger).toBe(true);
    const warning = render(dialog.content);
    expect(warning.container).toHaveTextContent('같은 예약에는 리뷰를 다시 쓸 수 없어요.');
    await approve(dialog);
    await waitFor(() => expect(calls.message.success).toHaveBeenCalledOnce());
    expect(api.delete).toHaveBeenCalledExactlyOnceWith('/api/reviews/32', { params: { expectedVersion: saved.editVersion } });
    expect(api.get.mock.calls.filter(([url]) => url === '/api/reviews/reservation/22')).toHaveLength(2);
});

it('rejects a review from a server without editing versions before asking to delete', async () => {
    review = { ...saved, editVersion: undefined };
    show('리뷰 삭제');
    await choose('리뷰 삭제');
    expect(await screen.findByText(/리뷰의 최신 상태를 확인할 수 없어요/)).toBeInTheDocument();
    expect(calls.confirm).not.toHaveBeenCalled();
    noWrite();
});

it('keeps the form intact when the server rejects an edit after final approval', async () => {
    show('리뷰 수정');
    await choose('대화에서 수정');
    const form = await screen.findByRole('form', { name: '리뷰 수정' });
    fillReview(form);
    api.put.mockRejectedValueOnce({ status: 409, message: '리뷰나 사진이 변경됐어요. 다시 불러와 확인해 주세요.' });
    fireEvent.submit(form);
    await approve(await modal());
    expect(await screen.findByRole('alert')).toHaveTextContent('리뷰나 사진이 변경됐어요.');
    expect(screen.getByRole('textbox', { name: '리뷰 내용' })).toHaveValue(updated.content);
    expect(calls.message.success).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledOnce();
});

it.each([{ editVersion: 'c'.repeat(64) }, { content: '다른 기기에서 먼저 변경했어요.' }, { photos: [{ id: 3 }] }, { memberId: 9 },
    { reservationId: 99 }, { mine: false }, { moderationHidden: true }])('keeps a changed review intact %o', async change => {
    show('리뷰 삭제');
    await choose('리뷰 삭제');
    await screen.findByText(saved.content);
    fireEvent.click(button('리뷰 삭제'));
    const dialog = await modal();
    review = { ...saved, ...change };
    await approve(dialog);
    expect(await screen.findByRole('alert')).toHaveTextContent('다시 선택해 주세요.');
    noWrite();
});

it('rechecks permission when another device uses the visit first', async () => {
    show('리뷰 작성');
    await choose('대화에서 작성');
    const form = await screen.findByRole('form', { name: '리뷰 작성' });
    fillReview(form);
    fireEvent.submit(form);
    const dialog = await modal();
    writeAllowed = false;
    await approve(dialog);
    expect(await screen.findByRole('alert')).toHaveTextContent('예약이나 리뷰가 바뀌었어요.');
    noWrite();
});

it('does not claim success if the edited review belongs to a different visit', async () => {
    show('리뷰 수정');
    await choose('대화에서 수정');
    const form = await screen.findByRole('form', { name: '리뷰 수정' });
    fillReview(form);
    api.put.mockResolvedValueOnce({ ...updated, reservationId: 40 });
    fireEvent.submit(form);
    await approve(await modal());
    expect(await screen.findByRole('alert')).toHaveTextContent('처리 결과를 확인하지 못했어요.');
    expect(calls.message.success).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledOnce();
});

async function openProfile() {
    const view = show('내 프로필 수정');
    await screen.findByRole('textbox', { name: '공개 닉네임' });
    return view;
}
it('keeps the existing public profile form, validates, and asks before one save', async () => {
    const { client } = await openProfile();
    const cache = vi.spyOn(client, 'setQueryData');
    expect(screen.getByRole('link', { name: '마이페이지에서 확인' })).toHaveAttribute('href', '/my-page?tab=profile');
    edit('공개 닉네임', ' ');
    fireEvent.click(button('저장'));
    expect(await screen.findByText('닉네임을 입력해주세요.')).toBeInTheDocument();
    expect(calls.confirm).not.toHaveBeenCalled();
    edit('공개 닉네임', ' 새 이름 ');
    edit('프로필 소개', '안녕하세요.');
    fireEvent.click(button('저장'));
    const first = await modal();
    noWrite();
    await act(async () => first.onCancel());
    expect(screen.getByRole('textbox', { name: '공개 닉네임' })).toHaveValue(' 새 이름 ');
    noWrite();
    const next = { ...profile, nickname: '새 이름', bio: '안녕하세요.' };
    api.put.mockResolvedValueOnce(next);
    await waitFor(() => expect(button('저장')).toBeEnabled());
    fireEvent.click(button('저장'));
    const second = await modal(2);
    const preview = render(second.content);
    expect(preview.container).toHaveTextContent('새 이름 · 로그인한 회원만');
    expect(preview.container).toHaveTextContent('리뷰 · 나만 보기');
    expect(preview.container).toHaveTextContent('새 메시지 받기 · 꺼짐');
    await approve(second);
    await waitFor(() => expect(calls.message.success).toHaveBeenCalledOnce());
    expect(api.put).toHaveBeenCalledExactlyOnceWith('/api/feed/me/profile', {
        nickname: next.nickname, bio: next.bio, visibility: 'MEMBERS', resetPhoto: false,
        activityVisibility: profile.activityVisibility, acceptsDirectMessages: false, expectedVersion: profile.editVersion,
    });
    expect(calls.checkAuth).toHaveBeenCalledWith(true);
    expect(cache).toHaveBeenCalledWith(['feed', 'me', 'profile'], next);
    expect(client.getQueriesData({ queryKey: ['assistant', 7, 3, 'profile'] })[0][1]).toEqual(next);
});

it.each([{ editVersion: undefined }, { editVersion: 'new' }, { editVersion: ['a'.repeat(64)] }])(
    'blocks an existing profile with an invalid edit version %o', async ({ editVersion }) => {
        freshProfile = { ...profile, editVersion };
        await openProfile();
        edit('공개 닉네임', '저장할 수 없는 이름');
        fireEvent.click(button('저장'));
        expect(await screen.findByRole('alert')).toHaveTextContent('최신 프로필을 확인할 수 없어요.');
        expect(calls.confirm).not.toHaveBeenCalled();
        noWrite();
    });

it('keeps the profile fields when the server detects an edit after approval', async () => {
    await openProfile();
    edit('공개 닉네임', '아직 저장 못한 이름');
    api.put.mockRejectedValueOnce({ status: 409, message: '프로필이나 사진이 변경됐어요. 다시 불러와 확인해 주세요.' });
    fireEvent.click(button('저장'));
    await approve(await modal());
    expect(await screen.findByRole('alert')).toHaveTextContent('프로필이나 사진이 변경됐어요.');
    expect(screen.getByRole('textbox', { name: '공개 닉네임' })).toHaveValue('아직 저장 못한 이름');
    expect(calls.message.success).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledOnce();
});

it.each([{ editVersion: 'c'.repeat(64) }, { bio: '외부 변경' }, { visibility: 'PUBLIC' }, { acceptsDirectMessages: true },
    { avatarUrl: '/avatar.png' }, { activityVisibility: { ...profile.activityVisibility, posts: 'PUBLIC' } }])(
    'never overwrites a concurrently edited public profile %o', async change => {
        await openProfile();
        edit('공개 닉네임', '새 이름');
        fireEvent.click(button('저장'));
        const dialog = await modal();
        freshProfile = { ...profile, ...change };
        await approve(dialog);
        expect(await screen.findByRole('alert')).toHaveTextContent('다른 곳에서 프로필이 바뀌어 저장하지 않았어요.');
        noWrite();
        expect(calls.checkAuth).not.toHaveBeenCalled();
    });

it.each(['account', 'unmount', 'expiry'])('expires profile approval at the %s boundary', async event => {
    const view = await openProfile();
    edit('공개 닉네임', '승인 대기 중');
    fireEvent.click(button('저장'));
    const dialog = await modal();
    if (event === 'unmount') {
        view.unmount();
        expect(calls.destroy).toHaveBeenCalledOnce();
        await approve(dialog);
    } else {
        let finish;
        api.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await approve(dialog);
        expect(finish).toBeTypeOf('function');
        if (event === 'account') calls.revision++;
        const clock = event === 'expiry' && vi.spyOn(Date, 'now').mockReturnValue(view.task.expiresAt);
        try { await act(async () => { finish(profile); }); }
        finally { if (clock) clock.mockRestore(); }
    }
    noWrite();
    expect(calls.message.success).not.toHaveBeenCalled();
});

it('does not put a foreign saved profile into the session cache', async () => {
    const { client } = await openProfile();
    const cache = vi.spyOn(client, 'setQueryData');
    edit('공개 닉네임', '수정한 이름');
    api.put.mockResolvedValueOnce({ ...profile, nickname: '수정한 이름', publicId: booking.storePublicId });
    fireEvent.click(button('저장'));
    await approve(await modal());
    expect(await screen.findByRole('alert')).toHaveTextContent('저장 결과를 확인하지 못했어요.');
    expect(cache).not.toHaveBeenCalledWith(['feed', 'me', 'profile'], expect.anything());
    expect(calls.message.success).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledOnce();
});
