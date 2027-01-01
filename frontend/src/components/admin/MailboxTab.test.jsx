import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import userEvent from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import { deleteMailDraft, listMailDrafts, readMailDraft, saveMailDraft } from '../../utils/mailDraftStorage';
import MailboxTab from './MailboxTab';
import useComposeMail from './useComposeMail';
import { API_ENDPOINTS } from '../../constants';
import { finishMail } from '../../services/bulkMailProgress';
import { saveWorkspaceHandoff } from '../../utils/workspaceHandoff';

const { message, confirm } = vi.hoisted(() => ({ message: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }, confirm: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('../../utils/mailDraftStorage', () => ({
    deleteMailDraft: vi.fn(), listMailDrafts: vi.fn(), readMailDraft: vi.fn(), saveMailDraft: vi.fn(),
}));
vi.mock('../../hooks', async importOriginal => ({
    ...(await importOriginal()), useMessage: () => ({ message, confirm }),
}));

const auth = useAuthStore.getState();
beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState(auth); vi.restoreAllMocks(); });

it.each([true, false])('uses the mail instant once for list and detail even on a local KST server, received=%s', async received => {
    const subject = '시간대 확인';
    const time = { mailInstant: '2026-12-24T05:37:42.250460Z' };
    const row = received ? { id: 3, ...time, title: subject, createdAt: '2026-12-24 14:37' }
        : { id: 4, ...time, subject, sentAt: '2026-12-24T14:37:42' };
    api.get.mockImplementation(async path => path.endsWith('/thread')
        ? { messages: [{ ...time, id: row.id, subject, received, at: '2026-12-24T14:37:42', text: '시간' }] }
        : { content: [row], page: { totalElements: 1 } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T05:40:03Z'));
    try {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<MemoryRouter initialEntries={['/admin?tab=mailbox&mailFolder=' + (received ? 'received' : 'sent')]}>
            <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
        </MemoryRouter>);
        const rowButton = await screen.findByRole('button', { name: /시간대 확인/ });
        expect(within(rowButton).getByText('2분 전')).toBeVisible();
        fireEvent.click(rowButton);
        const thread = await screen.findByRole('region', { name: '메일 대화' });
        expect(within(thread).getByText('2026. 12. 24. 14:37')).toBeVisible();
    } finally {
        vi.useRealTimers();
    }
});

it.each(['received', 'sent'])('opens only the selected %s result after reloading the authorized folder', async folder => {
    const received = folder === 'received';
    const path = '/admin?tab=mailbox&mailFolder=' + folder;
    useAuthStore.setState({ user: { id: 7, role: 'ADMIN', termsAgreed: true }, isLoggedIn: true,
        authRestoring: false, isLoggingOut: false, sessionRevision: 31 });
    const workspaceSearch = saveWorkspaceHandoff({ ownerId: 7, role: 'ADMIN', revision: 31, term: 'aws' }, path,
        { id: 22, field: 'search', key: received ? 'receivedMail' : 'sentMail' }, '메일 aws');
    const row = { id: 22, title: '일치한 문의', subject: '일치한 발신', memberName: '이름만 있는 문의',
        toEmail: 'guest@example.test', status: 'PENDING' };
    api.get.mockImplementation(async url => url.endsWith('/thread')
        ? { messages: [{ ...row, received, text: '일치한 본문', email: received ? null : row.toEmail }] }
        : { content: [{ ...row, id: 21, subject: '다른 발신', title: '다른 문의' }, row], totalElements: 2 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter initialEntries={[{ pathname: '/admin', search: path.slice(6), state: { workspaceSearch } }]}>
        <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
    </MemoryRouter>);
    const thread = await screen.findByRole('region', { name: '메일 대화' });
    expect(screen.getByRole('heading', { name: received ? row.title : row.subject })).toBeVisible();
    expect(api.get.mock.calls[0][1].params).toMatchObject({ page: 0, size: 20, search: 'aws', summary: true });
    if (received) expect(within(thread).getByText(row.memberName)).toBeVisible();
    expect(api.get.mock.calls.some(([url]) => url.endsWith('/21/thread'))).toBe(false);
});

it.each([
    ['received', false, false], ['sent', false, false], ['received', true, false], ['received', false, true],
])('keeps long subjects out of the toolbar and returns to the same mobile row (%s, site %s, reduced %s)',
async (folder, siteInquiries, reduced) => {
    vi.stubGlobal('innerWidth', 360);
    const received = folder === 'received';
    const subject = '신청 상태 확인 ' + 'LongSubject'.repeat(16);
    const email = 'inquiry@example.test';
    const row = { id: 22, title: subject, subject, toEmail: email, memberEmail: email, status: 'PENDING',
        inboundEmail: received && !siteInquiries };
    api.get.mockImplementation(async url => url.endsWith('/thread')
        ? { messages: [{ ...row, received, email, text: '내용' }] }
        : { content: [row], totalElements: 1 });
    const match = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation(query => query.includes('prefers-reduced-motion')
        ? { matches: reduced, addEventListener() {}, removeEventListener() {} } : match.call(window, query));
    const animations = [];
    const prior = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(frames) {
        animations.push({ target: this, frames });
        return { cancel() {} };
    } });
    try {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const path = siteInquiries ? '/admin?tab=inquiries' : '/admin?tab=mailbox&mailFolder=' + folder;
        render(<MemoryRouter initialEntries={[path]}>
            <QueryClientProvider client={client}><MailboxTab siteInquiries={siteInquiries} /></QueryClientProvider>
        </MemoryRouter>);
        const opener = await screen.findByRole('button', { name: /LongSubject/ });
        fireEvent.click(opener);
        await screen.findByRole('region', { name: '메일 대화' });
        const toolbar = screen.getByRole('group', { name: '선택한 메일 작업' });
        const title = screen.getByRole('heading', { name: subject });
        expect(title.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(toolbar.previousElementSibling).toHaveClass('reserve-detail-info-rows');
        expect(toolbar.nextElementSibling).toHaveClass('reserve-mail-entry-body');
        expect(within(toolbar).getByRole('button', { name: '휴지통' })).toBeVisible();
        expect(screen.queryAllByRole('button', { name: '답변하기' })).toHaveLength(received ? 1 : 0);
        const back = screen.getByRole('button', { name: '목록으로' });
        expect(toolbar).not.toContainElement(back);
        const thread = screen.getByRole('region', { name: '메일 대화' });
        const direction = within(thread).getByRole('heading', { name: siteInquiries ? '받은 문의' : received ? '받은 메일' : '보낸 메일' });
        const heading = direction.closest('.reserve-mail-heading');
        expect(thread.firstElementChild.firstElementChild).toBe(heading);
        expect(heading.firstElementChild).toBe(back.closest('.reserve-mail-back'));
        expect(heading.firstElementChild.nextElementSibling).toBe(direction);
        expect(heading.nextElementSibling).toBe(title);
        expect(back).toHaveFocus();
        animations.length = 0;
        fireEvent.click(back);
        await waitFor(() => expect(opener).toHaveFocus());
        const returns = animations.filter(({ target }) => target.contains(opener));
        expect(returns).toHaveLength(reduced ? 0 : 1);
        if (!reduced) expect(returns[0].frames[0].transform).toBe('translateX(-12px)');
        expect(api.get).toHaveBeenCalledTimes(2);
    } finally {
        if (prior) Object.defineProperty(HTMLElement.prototype, 'animate', prior);
        else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
});

it.each([false, true])('changes the mailbox layout at 768px without delaying the list or fetching twice (site %s)', async siteInquiries => {
    vi.stubGlobal('innerWidth', 1024);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let resolve;
    api.get.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const { container } = render(<MemoryRouter><QueryClientProvider client={client}>
        <MailboxTab siteInquiries={siteInquiries} />
    </QueryClientProvider></MemoryRouter>);
    expect(container.querySelector('.reserve-mail-list-panel .reserve-mail-row-skeleton')).toBeInTheDocument();
    expect(container.querySelector('.reserve-mail-detail-panel .reserve-skeleton-block')).toBeInTheDocument();
    resolve({ content: [{ id: 4, title: '검증용 문의' }], page: { totalElements: 1 } });
    const row = await screen.findByRole('button', { name: /검증용 문의/ });
    expect(row.closest('.reserve-mail-list-panel')).toBeInTheDocument();
    vi.stubGlobal('innerWidth', 767);
    fireEvent.resize(window);
    expect(container.querySelector('.reserve-mail-detail-panel')).toBeNull();
    expect(screen.getByRole('button', { name: /검증용 문의/ })).toBeVisible();
    vi.stubGlobal('innerWidth', 768);
    fireEvent.resize(window);
    expect(container.querySelector('.reserve-mail-detail-panel')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it.each([['received', false], ['sent', false], ['received', true]])('loads only summaries before selecting a %s message (site %s)', async (folder, siteInquiries) => {
    const received = folder === 'received';
    const row = received ? { id: 7, title: '문의 제목', contentPreview: '목록 미리보기', memberEmail: 'one@example.test' }
        : { id: 7, subject: '발신 제목', bodyPreview: '목록 미리보기', toEmail: 'one@example.test' };
    const url = siteInquiries ? '/admin?tab=inquiries' : '/admin?tab=mailbox&mailFolder=' + folder;
    api.get.mockResolvedValueOnce({ content: [row], page: { totalElements: 1 } })
        .mockResolvedValueOnce({ messages: [{ id: 7, received, text: '상세 전용 내용', email: 'one@example.test', attachments: [] }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter initialEntries={[url]}><QueryClientProvider client={client}>
        <MailboxTab siteInquiries={siteInquiries} /></QueryClientProvider></MemoryRouter>);
    const item = await screen.findByRole('button', { name: /목록 미리보기/ });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0][0]).toBe(received ? '/api/inquiries/admin/all' : '/api/admin/mail/sent');
    expect(api.get.mock.calls[0][1].params).toEqual({ summary: true, size: 20, page: 0,
        ...(received && { source: siteInquiries ? 'SITE' : 'EMAIL' }) });
    expect(screen.queryByText('상세 전용 내용')).toBeNull();
    fireEvent.click(item);
    expect(await screen.findByText('상세 전용 내용')).toBeVisible();
    expect(api.get.mock.calls[1][0]).toBe('/api/admin/mail/' + folder + '/7/thread');
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(client.getQueryCache().getAll().find(query => query.state.data?.mails).state.data.mails).toEqual([row]);
});

it.each([true, false])('confirms and moves only the corresponding message from the opposite folder (received %s)', async received => {
    const sent = { id: 12, received: false, subject: '발신 안내', email: 'one@example.test', text: '같은 내용' };
    const inbox = { ...sent, received: true, subject: 'Re: 발신 안내', status: 'PENDING', inboundEmail: true };
    const row = received ? { ...sent, toEmail: sent.email } : { ...inbox, title: inbox.subject, memberEmail: inbox.email };
    let messages = [sent, inbox];
    api.get.mockImplementation(async path => path.endsWith('/thread')
        ? { messages } : { content: [row], totalElements: 1 });
    api.delete.mockImplementation(async () => { messages = messages.filter(item => item.received !== received); });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const folder = received ? 'sent' : 'received';
    render(<MemoryRouter initialEntries={['/admin?tab=mailbox&mailFolder=' + folder]}>
        <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
    </MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /발신 안내/ }));
    const target = await screen.findByRole('article', { name: received ? '받은 답장' : '보낸 메일' });
    fireEvent.click(within(target).getByRole('button', { name: '휴지통' }));
    const dialog = confirm.mock.lastCall[0];
    expect(dialog.title).toContain(received ? '받은 메일' : '보낸 메일');
    expect(dialog.content).toContain('"' + (received ? inbox.subject : sent.subject) + '"');
    expect(api.delete).not.toHaveBeenCalled();
    await act(async () => dialog.onOk());
    expect(api.delete).toHaveBeenCalledExactlyOnceWith(received ? '/api/inquiries/admin/12' : '/api/admin/mail/sent/12');
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(screen.getByRole('article')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { name: row.subject })).toBeVisible();
});

it('opens, replies to and trashes a received inquiry independently of sent mail', async () => {
    let inquiry = { id: 9, memberEmail: 'guest@example.test', title: '합성 예약 문의', content: '합성 문의 내용',
        status: 'PENDING', statusDisplayName: '답변 대기', categoryDisplayName: '기타 문의', inboundEmail: true,
        replySubject: 'Re: 합성 예약 문의', createdAt: '2026-11-12 12:00' };
    const sent = { id: 9, toEmail: 'sent@example.test', subject: '합성 발송 기록', body: '합성 발송 내용', sentAt: '2026-11-12T12:01:00' };
    api.get.mockImplementation(async url => {
        if (url.endsWith('/photos')) return [url.startsWith('/api/inquiries') ? 81 : 91];
        const content = [url === '/api/inquiries/admin/all' ? inquiry : sent].filter(Boolean);
        return { content, page: { totalElements: content.length } };
    });
    api.post.mockImplementation(async (_url, { answer }) => {
        if (_url.endsWith('/preview')) return { html: '<!DOCTYPE html><html><head></head><body>RESERVE 답변</body></html>' };
        inquiry = { ...inquiry, status: 'ANSWERED', statusDisplayName: '답변 완료', answer };
        return inquiry;
    });
    api.delete.mockImplementation(async () => { inquiry = null; });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/admin?tab=mailbox']}>
        <ConfigProvider theme={{ token: { motion: false } }}>
            <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
        </ConfigProvider>
    </MemoryRouter>);

    await user.click(await screen.findByRole('button', { name: /합성 예약 문의/ }));
    expect(screen.getByText('지원 이메일')).toBeInTheDocument();
    expect(screen.getByText('답변 대기', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('답변 대기', { exact: true }).closest('.ant-badge')).toBeNull();
    expect(await screen.findByRole('button', { name: '첨부 사진 크게 보기' })).toBeInTheDocument();
    const reply = screen.getByRole('button', { name: '답변하기' });
    expect(reply).toHaveClass('reserve-icon-tool');
    expect(reply.querySelector('.anticon-rollback svg')).toBeInTheDocument();
    await user.click(reply);
    const dialog = await screen.findByRole('dialog');
    const answer = within(dialog).getByRole('textbox', { name: '답변' });
    expect(within(dialog).queryByRole('button', { name: '답변 초안' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '초안 넣기' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([path]) => path.endsWith('/reply-draft'))).toBe(false);
    expect(answer).toHaveValue('');
    expect(api.post).not.toHaveBeenCalled();
    await user.type(answer, '예약을 확인했어요.');
    await user.click(within(dialog).getByRole('button', { name: '미리보기' }));
    expect(within(dialog).getByText('Re: 합성 예약 문의')).toBeInTheDocument();
    expect(await within(dialog).findByTitle('발송될 메일 디자인')).toHaveAttribute('srcdoc', expect.stringContaining('RESERVE 답변'));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0]).toBe('/api/admin/mail/preview');
    await user.click(within(dialog).getByRole('button', { name: '수정하기' }));
    expect(within(dialog).getByRole('textbox', { name: '답변' })).toHaveValue('예약을 확인했어요.');
    await user.click(within(dialog).getByRole('button', { name: '미리보기' }));
    await user.click(within(dialog).getByRole('button', { name: '답변 보내기' }));
    await waitFor(() => expect(message.success).toHaveBeenCalledWith('문의 답변 메일을 보냈어요.'));
    expect(api.post).toHaveBeenCalledWith('/api/inquiries/admin/9/reply', { answer: '예약을 확인했어요.' });
    expect(screen.queryByRole('button', { name: '답변하기' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '휴지통' }));
    await act(async () => confirm.mock.lastCall[0].onOk());
    expect(api.delete).toHaveBeenCalledWith('/api/inquiries/admin/9');
    expect(await screen.findByText('받은 메일이 없어요.')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: '보낸 메일' }));
    await user.click(await screen.findByRole('button', { name: /합성 발송 기록/ }));
    expect(await screen.findByRole('button', { name: '첨부 사진 크게 보기' })).toBeInTheDocument();
    expect(screen.queryByText('합성 문의 내용')).not.toBeInTheDocument();
});

it('shows received and sent mail times in Korea Standard Time', async () => {
    const inquiry = {
        id: 12, title: '수신 시간 테스트', memberEmail: 'guest@example.test',
        status: 'PENDING', createdAt: '2026-11-19 15:01:00.123456',
    };
    const sent = { id: 13, subject: '발송 시간 테스트', toEmail: 'guest@example.test', sentAt: '2026-11-20T00:00:00+09:00' };
    api.get.mockImplementation(async url => {
        if (url.endsWith('/photos')) return [];
        return { content: [url === '/api/inquiries/admin/all' ? inquiry : sent], page: { totalElements: 1 } };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T15:02:30Z'));
    try {
        render(<MemoryRouter initialEntries={['/admin?tab=mailbox']}>
            <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
        </MemoryRouter>);

        const receivedRow = await screen.findByRole('button', { name: /수신 시간 테스트/ });
        expect(within(receivedRow).getByText('1분 전')).toBeInTheDocument();
        fireEvent.click(receivedRow);
        expect(screen.getByText('2026. 11. 20. 00:01')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('radio', { name: '보낸 메일' }));
        const sentRow = await screen.findByRole('button', { name: /발송 시간 테스트/ });
        expect(within(sentRow).getByText('2분 전')).toBeInTheDocument();
        fireEvent.click(sentRow);
        expect(screen.getByText('2026. 11. 20. 00:00')).toBeInTheDocument();
    } finally {
        vi.useRealTimers();
    }
});

it('일괄 발송 직전에도 미선택을 차단하고 늦은 접수 응답이 새 메일의 유형을 지우지 않아요', async ({ onTestFinished }) => {
    vi.stubGlobal('crypto', webcrypto);
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const batchId = crypto.randomUUID();
    const receipt = Promise.withResolvers();
    api.post.mockReturnValueOnce(receipt.promise);
    const { result, unmount } = renderHook(() => useComposeMail({
        message, ownerId: 27, draftKey: ['drafts', 27], onSendError: vi.fn(),
    }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    onTestFinished(() => { unmount(); finishMail('27', batchId); client.clear(); });
    const recipients = ['one@example.test', 'two@example.test'];
    const form = { toEmail: recipients.join('; '), subject: '유형 확인', body: '메일 본문', marketing: null };
    act(() => { result.current.startCompose(); result.current.setComposeForm(form); });
    act(() => { result.current.handleComposeSend([]); });
    expect(result.current.errors.marketing).toBe('메일 유형을 선택해주세요.');
    expect(api.post).not.toHaveBeenCalled();
    act(() => result.current.setComposeForm({ ...form, marketing: true }));
    act(() => result.current.handleComposeSend([]));
    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith(API_ENDPOINTS.MAIL.BULK,
        { subject: form.subject, body: form.body, marketing: true, recipients }, expect.any(Object)));
    const next = { ...form, marketing: false, subject: '새 안내' };
    act(() => { result.current.startCompose(); result.current.setComposeForm(next); });
    receipt.resolve({ batchId, localOnly: true, total: 2, pending: 2, simulated: 0, sent: 0, blocked: 0, review: 0, issues: [] });
    await waitFor(() => expect(message.success).toHaveBeenCalledWith('모의 발송을 접수했어요.'));
    expect(result.current.composing).toBe(true);
    expect(result.current.composeForm).toEqual(next);
});

it('saves to the draft hub, reopens the associated editor, and clears the draft on confirmed send', async () => {
    useAuthStore.setState({ user: { id: 7, role: 'ADMIN' }, isLoggedIn: true });
    const photo = new File(['draft-image'], 'draft.png', { type: 'image/png' });
    const savedAt = Date.parse('2026-11-18T11:00:00+09:00');
    let draft;
    saveMailDraft.mockImplementation(async (_owner, record) => { draft = { ...record, id: 'fixture-draft', savedAt }; });
    readMailDraft.mockImplementation(async () => draft);
    deleteMailDraft.mockImplementation(async () => { draft = null; });
    api.get.mockResolvedValue({ content: [], page: { totalElements: 0 } });
    let sendAttempts = 0;
    api.post.mockImplementation(async url => {
        if (url.endsWith('/preview')) return { html: '<!DOCTYPE html><html><head></head><body>RESERVE</body></html>' };
        if (++sendAttempts === 1) throw new Error('offline');
        return {};
    });
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mail-draft');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/admin?tab=mailbox']}>
        <QueryClientProvider client={client}><ConfigProvider theme={{ token: { motion: false } }}><Routes>
            <Route path="/admin" element={<MailboxTab />} />
            <Route path="/drafts" element={<Link to="/admin?tab=mailbox&mailFolder=sent" state={{ mailDraftResume: 'fixture-draft' }}>초안 이어서 작성</Link>} />
        </Routes></ConfigProvider></QueryClientProvider>
    </MemoryRouter>);

    await user.click(await screen.findByRole('button', { name: '새 메일' }));
    const modal = () => within(screen.getByRole('dialog'));
    fireEvent.change(modal().getByRole('textbox', { name: '받는 사람' }), { target: { value: 'guest@example.test' } });
    fireEvent.change(modal().getByRole('textbox', { name: '제목' }), { target: { value: '합성 발송 초안' } });
    fireEvent.change(modal().getByRole('textbox', { name: '내용' }), { target: { value: '작성한 본문' } });
    const types = within(modal().getByRole('radiogroup', { name: '메일 유형' }));
    expect(types.getAllByRole('radio', { checked: false })).toHaveLength(2);
    types.getByRole('radio', { name: '일반 안내' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(types.getByRole('radio', { name: '광고성 메일' })).toBeChecked();
    expect(modal().getByText(/광고 메일 수신에 동의한 경우/)).toBeVisible();
    expect(modal().getByRole('textbox', { name: '받는 사람' })).toBeEnabled();
    await user.upload(screen.getByRole('dialog').querySelector('input[type=file]'), photo);
    await user.click(modal().getByRole('button', { name: '임시저장' }));
    const resume = await screen.findByRole('link', { name: '초안 이어서 작성' });
    expect(saveMailDraft).toHaveBeenCalledExactlyOnceWith(7, {
        id: undefined, form: { toEmail: 'guest@example.test', subject: '합성 발송 초안', body: '작성한 본문', marketing: true }, photos: [photo],
    });
    expect(api.post).not.toHaveBeenCalled();

    expect(listMailDrafts).not.toHaveBeenCalled();
    await user.click(resume);
    await waitFor(() => expect(modal().getByRole('textbox', { name: '받는 사람' })).toHaveValue('guest@example.test'));
    expect(modal().getByRole('radio', { name: '광고성 메일' })).toBeChecked();
    expect(modal().getByRole('textbox', { name: '내용' })).toHaveValue('작성한 본문');
    expect(createUrl).toHaveBeenLastCalledWith(photo);
    const save = modal().getByRole('button', { name: '임시저장' });
    expect(save).toBeDisabled();
    await user.click(modal().getByRole('radio', { name: '일반 안내' }));
    expect(save).toBeEnabled();
    await user.click(modal().getByRole('radio', { name: '광고성 메일' }));
    expect(save).toBeDisabled();
    expect(saveMailDraft).toHaveBeenCalledTimes(1);
    expect(deleteMailDraft).not.toHaveBeenCalled();
    await user.click(modal().getByRole('button', { name: '미리보기' }));
    await modal().findByTitle('발송될 메일 디자인');
    expect(modal().getByText('광고성 메일')).toBeVisible();
    expect(deleteMailDraft).not.toHaveBeenCalled();
    await user.click(modal().getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(message.error).toHaveBeenCalledWith('메일 발송에 실패했어요.'));
    expect(modal().getByText('광고성 메일')).toBeVisible();
    expect(deleteMailDraft).not.toHaveBeenCalled();
    await user.click(modal().getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(deleteMailDraft).toHaveBeenCalledExactlyOnceWith(7, 'fixture-draft', savedAt));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('keeps the received mail pagination and focus across a delayed page request', async () => {
    let resolvePage;
    const mail = (id, title) => ({ id, title, content: '합성 문의 내용', memberEmail: 'guest@example.test', status: 'PENDING' });
    api.get.mockImplementation((_url, { params }) => params.page === 0
        ? Promise.resolve({ content: [mail(7, '첫 문의')], totalElements: 21 })
        : new Promise(resolve => { resolvePage = resolve; }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<MemoryRouter initialEntries={['/admin?tab=mailbox']}>
        <QueryClientProvider client={client}><MailboxTab /></QueryClientProvider>
    </MemoryRouter>);

    await screen.findByText('첫 문의');
    const pager = container.querySelector('.ant-pagination');
    const nextPage = within(pager).getByText('2').closest('[tabindex="0"]');
    nextPage.focus();
    fireEvent.click(nextPage);
    await waitFor(() => expect(resolvePage).toBeTypeOf('function'));
    expect(screen.queryByText('첫 문의')).not.toBeInTheDocument();
    expect(container.querySelector('.ant-pagination')).toBe(pager);
    expect(nextPage).toHaveFocus();

    await act(async () => resolvePage({ content: [mail(8, '둘째 문의')], totalElements: 21 }));
    await screen.findByText('둘째 문의');
    expect(container.querySelector('.ant-pagination')).toBe(pager);
    expect(nextPage).toHaveFocus();
});
