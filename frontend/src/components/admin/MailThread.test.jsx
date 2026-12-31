import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { App, ConfigProvider } from 'antd';
import api from '../../api/axios';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import MailThread from './MailThread';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => vi.resetAllMocks());

function openThread({ received = true, id = 12, selectedName, onTrash, trashing, back } = {}) {
    const onReply = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter>
        <ConfigProvider theme={{ token: { motion: false } }}>
            <App><QueryClientProvider client={client}>
                <MailThread mailId={id} received={received} selectedName={selectedName} back={back}
                    formatDate={value => value} onReply={onReply} onTrash={onTrash} trashing={trashing} ownerId={5}>
                    기존 문의
                </MailThread>
            </QueryClientProvider></App>
        </ConfigProvider>
    </MemoryRouter>);
    return onReply;
}

const sender = 'sender@example.test';
const message = (id, received, text, extra = {}) => ({
    id, received, email: sender, subject: '합성 문의', at: '2026-12-01 10:00', text,
    html: '<main><b>' + text + '</b></main>', attachments: [], ...extra,
});

it.each([[true, true, '받은 메일'], [false, false, '보낸 메일'], [true, false, '받은 문의']])(
    'labels a single message before its subject (%s, %s)', async (received, inboundEmail, label) => {
        api.get.mockResolvedValueOnce({ messages: [message(12, received, '단일 본문', { inboundEmail })], hasMore: false });
        openThread({ received });
        const article = await screen.findByRole('article', { name: label });
        expect(within(article).getByRole('heading', { name: label }).nextElementSibling)
            .toBe(within(article).getByRole('heading', { name: '합성 문의' }));
    });

it.each([true, false])('shows the same ordered thread, even with equal sent and received IDs (inbox %s)', async received => {
    const rows = [message(12, true, '원본', { status: 'ANSWERED' }), message(12, false, '첫 답장'),
        message(13, true, '다시 문의', { status: 'PENDING', replySubject: 'Re: 합성 문의' })];
    api.get.mockResolvedValue({ messages: rows, hasMore: false });
    const reply = openThread({ received });
    const thread = await screen.findByRole('region', { name: '메일 대화' });
    expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/admin/mail/' + (received ? 'received' : 'sent') + '/12/thread',
        expect.objectContaining({ params: { page: 0, focus: true } }));
    const frames = within(thread).getAllByTitle(/메일 원본/);
    expect(frames).toHaveLength(3);
    const [inbound, outbound] = within(thread).getAllByRole('article');
    for (const [field, glyph] of [['보낸 사람', 'mail'], ['받은 시간', 'clock-circle'], ['문의 번호', 'file-text']]) {
        expect(within(inbound).getByText(field).parentElement.querySelector('.anticon-' + glyph + ' svg')).toBeInTheDocument();
    }
    expect(within(inbound).getByRole('button', { name: '문의 번호 복사' })).toBeEnabled();
    expect(within(outbound).getByText('보낸 시간').parentElement.querySelector('.anticon-clock-circle svg')).toBeInTheDocument();
    expect(within(outbound).getByText('받는 사람').parentElement.querySelector('.anticon-mail svg')).toBeInTheDocument();
    for (const [i, frame] of frames.entries()) {
        expect(frame.getAttribute('srcdoc')).toContain('<b>' + rows[i].text + '</b>');
        expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
        expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    }
    fireEvent.click(within(thread).getByRole('button', { name: '답변하기' }));
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ id: 13, memberEmail: sender, replySubject: 'Re: 합성 문의' }));
    expect(api.post).not.toHaveBeenCalled();
    expect(within(thread).queryByRole('radio', { name: '텍스트' })).toBeNull();
    expect(within(thread).getAllByTitle(/메일 원본/)).toHaveLength(3);
});

it('keeps the selected sender name when the address is absent without treating the name as a reply address', async () => {
    const missingAddress = { email: null, status: 'PENDING' };
    api.get.mockResolvedValueOnce({ messages: [
        message(12, true, '원본', missingAddress), message(13, true, '후속 문의', missingAddress),
    ] });
    openThread({ selectedName: '합성 문의자' });
    expect(await screen.findByText('합성 문의자')).toBeVisible();
    expect(screen.getByText('받은 문의')).toBeVisible();
    expect(screen.queryByRole('button', { name: '답변하기' })).toBeNull();
});

it('shows every loaded message without disclosure buttons or view selectors', async () => {
    const messages = Array.from({ length: 6 }, (_, index) => message(index + 12, index % 2 === 0,
        '대화 ' + index, { rawAvailable: true }));
    api.get.mockResolvedValueOnce({ messages });
    openThread();
    const thread = await screen.findByRole('region', { name: '메일 대화' });
    expect(within(thread).getAllByRole('article')).toHaveLength(6);
    const frames = within(thread).getAllByTitle(/메일 원본/);
    expect(frames).toHaveLength(6);
    frames.forEach((frame, index) => {
        expect(frame).toBeVisible();
        expect(frame.getAttribute('srcdoc')).toContain('대화 ' + index);
    });
    expect(thread.querySelector('button[aria-expanded], select, [role="combobox"], [role="radiogroup"], pre')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('renders sanitized HTML directly, without requesting MIME or exposing hidden headers', async () => {
    const html = '<main><strong>안내</strong><script>window.untrusted=true</script></main>';
    const writeText = vi.fn().mockResolvedValue();
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
        api.get.mockResolvedValueOnce({ messages: [message(12, true, '안내', { html, rawAvailable: true,
            messageId: '<hidden@example.test>' })] });
        openThread();
        const thread = await screen.findByRole('region', { name: '메일 대화' });
        const document = within(thread).getByTitle('받은 메일 원본').getAttribute('srcdoc');
        expect(document).toContain('<strong>안내</strong>');
        expect(document).not.toContain('<script>');
        expect(thread.textContent).not.toContain('hidden@example.test');
        expect(thread.querySelector('strong, script, pre')).toBeNull();
        const copy = within(thread).getByRole('button', { name: '본문 텍스트 복사' });
        fireEvent.click(copy);
        expect(writeText).toHaveBeenCalledExactlyOnceWith('안내');
        expect(await screen.findByText('복사했어요.')).toBeVisible();
        expect(copy).toHaveAccessibleName('본문 텍스트 복사됨');
        expect(copy.querySelector('.anticon-check svg')).toBeInTheDocument();
        expect(within(thread).getByRole('button', { name: '문의 번호 복사' }).querySelector('.anticon-copy svg')).toBeInTheDocument();

        writeText.mockRejectedValueOnce(new Error('blocked'));
        fireEvent.click(copy);
        expect(await screen.findByText(/복사하지 못했어요/)).toBeVisible();
        expect(screen.queryByText('복사했어요.')).toBeNull();
        expect(copy).toHaveAccessibleName('본문 텍스트 복사');
        expect(copy.querySelector('.anticon-copy svg')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(api.post).not.toHaveBeenCalled();
    } finally {
        if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
    }
});

it('shows a reconstructed sent template without supplemental labels or raw selectors', async () => {
    api.get.mockResolvedValueOnce({ messages: [message(12, false, '옛 답변', {
        reconstructedHtml: true, messageId: '<sent@example.test>',
    })] });
    openThread({ received: false });
    expect((await screen.findByTitle('보낸 메일 원본')).getAttribute('srcdoc')).toContain('옛 답변');
    expect(screen.queryByText(/현재 발송 서식/)).toBeNull();
    expect(screen.queryByText(/sent@example.test/)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('shows text safely when no formatted body was stored', async () => {
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '<img src="x"> 문의', { rawAvailable: true, html: null })] });
    openThread();
    const plain = await screen.findByText('<img src="x"> 문의');
    expect(plain.childElementCount).toBe(0);
    expect(screen.queryByTitle('받은 메일 원본')).toBeNull();
    expect(screen.queryByText('메일 보기 방식')).toBeNull();
    expect(screen.getByRole('button', { name: '글자로만 보기', pressed: true })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'HTML 태그 보기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '본문 텍스트 복사' })).toBeEnabled();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('keeps identical sent and received messages distinct and only acts on the matching record', async () => {
    const sent = message(12, false, '같은 내용');
    const received = message(12, true, '같은 내용', { inboundEmail: true, status: 'PENDING' });
    api.get.mockResolvedValueOnce({ messages: [sent, received] });
    const trash = vi.fn();
    const reply = openThread({ received: false, onTrash: trash });
    const first = within(await screen.findByRole('article', { name: '보낸 메일' }));
    const second = within(screen.getByRole('article', { name: '받은 답장' }));
    expect(first.getByRole('heading', { name: '보낸 메일' })).toBeVisible();
    expect(first.queryByRole('button', { name: '답변하기' })).toBeNull();
    expect(second.getByRole('heading', { name: '받은 답장' })).toBeVisible();
    expect(second.getByText('상태').parentElement).toHaveTextContent('답변 대기');
    expect(second.getByText('종류').parentElement).toHaveTextContent('지원 이메일');
    expect(second.getByText('종류').closest('.reserve-detail-info-rows')).toContainElement(second.getByText('문의 번호'));
    const answer = second.getByRole('button', { name: '답변하기' });
    const remove = second.getByRole('button', { name: '휴지통' });
    expect(answer.closest('.reserve-icon-tool-wrapper').nextElementSibling).toBe(remove.closest('.reserve-icon-tool-wrapper'));
    fireEvent.click(answer);
    expect(reply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 12, memberEmail: sender }));
    fireEvent.click(remove);
    fireEvent.click(first.getByRole('button', { name: '휴지통' }));
    expect(trash.mock.calls).toEqual([[received], [sent]]);
});

it('explains reply on hover and trash on keyboard focus without executing either action', async () => {
    const user = userEvent.setup();
    const onTrash = vi.fn();
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '문의', { status: 'PENDING' })] });
    const reply = openThread({ onTrash });
    const answer = await screen.findByRole('button', { name: '답변하기' });
    const trash = screen.getByRole('button', { name: '휴지통' });
    await user.hover(answer);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('답변하기');
    await user.unhover(answer);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    act(() => answer.focus());
    await user.tab();
    expect(trash).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('휴지통');
    expect(reply).not.toHaveBeenCalled();
    expect(onTrash).not.toHaveBeenCalled();
});

it('keeps a pending trash action disabled even when the message has no body', async () => {
    const onTrash = vi.fn();
    api.get.mockResolvedValueOnce({ messages: [message(12, false, '', { html: null })] });
    openThread({ received: false, onTrash, trashing: true });
    const trash = await screen.findByRole('button', { name: '휴지통' });
    expect(screen.queryByRole('group', { name: '본문 도구' })).toBeNull();
    expect(trash).toBeDisabled();
    fireEvent.click(trash);
    expect(onTrash).not.toHaveBeenCalled();
});

it.each([true, false])('shows each actual subject once and marks only the requested mail (reply selected %s)', async selectedReply => {
    const original = '창가 좌석 예약 안내';
    const answer = 'Re: 방문 시간 변경 문의';
    api.get.mockResolvedValueOnce({ messages: [
        message(12, false, '안내', { subject: original }),
        message(13, true, '문의', { subject: answer }),
    ] });
    openThread({ received: selectedReply, id: selectedReply ? 13 : 12 });
    const sent = await screen.findByRole('article', { name: '보낸 메일' });
    const reply = screen.getByRole('article', { name: '받은 답장' });
    expect(sent).toContainElement(screen.getByRole('heading', { name: original }));
    expect(reply).toContainElement(screen.getByRole('heading', { name: answer }));
    expect(selectedReply ? reply : sent).toHaveAttribute('aria-current', 'true');
    expect(selectedReply ? sent : reply).not.toHaveAttribute('aria-current');
    expect(sent.nextElementSibling).toBe(reply);
});

it('gives a single mail without a subject one fallback title', async () => {
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '단독', { subject: '   ' })] });
    openThread();
    await screen.findByRole('region', { name: '메일 대화' });
    expect(screen.getByRole('heading', { name: '(제목 없음)' })).toBeVisible();
});

it('switches just one message to text or inert HTML and restores its design on a second click', async () => {
    const html = '<main><b>서식</b><script>bad()</script><img src="https://static.example.test/abc.png"></main>';
    api.get.mockResolvedValueOnce({ messages: [
        message(12, true, '글자만', { html, rawAvailable: true, messageId: 'private-header' }),
        message(13, false, '다른 메일'),
    ] });
    openThread();
    const first = await screen.findByRole('article', { name: '받은 메일' });
    const otherFrame = screen.getByTitle('보낸 메일 원본');
    const text = within(first).getByRole('button', { name: '글자로만 보기' });
    const code = within(first).getByRole('button', { name: 'HTML 태그 보기' });
    fireEvent.click(text);
    expect(text).toHaveAttribute('aria-pressed', 'true');
    expect(within(first).getByText('글자만')).toBeVisible();
    expect(first.querySelector('iframe, pre')).toBeNull();
    fireEvent.click(code);
    expect(code).toHaveAttribute('aria-pressed', 'true');
    expect(text).toHaveAttribute('aria-pressed', 'false');
    expect(first.querySelector('pre code').textContent).toBe(html);
    expect(first.querySelector('iframe, script, img, pre code :not(span)')).toBeNull();
    for (const part of first.querySelectorAll('pre code span')) expect(part.getAttributeNames()).toEqual(['class']);
    for (const kind of ['tag', 'attr', 'value']) expect(first.querySelector('.reserve-mail-source__' + kind)).toBeVisible();
    expect(first.textContent).not.toContain('private-header');
    fireEvent.click(code);
    expect(code).toHaveAttribute('aria-pressed', 'false');
    const frame = within(first).getByTitle('받은 메일 원본');
    expect(frame.getAttribute('srcdoc')).toContain('<b>서식</b>');
    expect(frame.getAttribute('srcdoc')).not.toMatch(/<script|bad\(\)/);
    expect(frame.getAttribute('srcdoc')).toContain("script-src 'none'");
    expect(frame.getAttribute('srcdoc')).toContain('src="https://static.example.test/abc.png"');
    expect(otherFrame.getAttribute('srcdoc')).not.toContain('static.example.test');
    fireEvent.click(text);
    fireEvent.click(text);
    expect(within(first).getByTitle('받은 메일 원본')).toBeVisible();
    expect(screen.getByTitle('보낸 메일 원본')).toBe(otherFrame);
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('never offers to trash a reply embedded in a legacy inquiry without its own id', async () => {
    api.get.mockResolvedValueOnce({ messages: [
        message(12, true, '과거 문의', { status: 'ANSWERED' }),
        message(null, false, '과거 답변', { reconstructedHtml: true }),
    ] });
    openThread({ onTrash: vi.fn() });
    const legacy = within(await screen.findByRole('article', { name: '보낸 답장' }));
    expect(legacy.queryByRole('button', { name: '휴지통' })).toBeNull();
    expect(legacy.getByRole('button', { name: '재구성된 HTML 보기' })).toBeEnabled();
    expect(screen.getAllByRole('button', { name: '휴지통' })).toHaveLength(1);
});

it('prepends older messages without duplicating responses when the page boundary shifts', async () => {
    const second = message(13, true, '두 번째');
    api.get.mockResolvedValueOnce({ messages: [second, message(14, false, '세 번째')], hasMore: true })
        .mockResolvedValueOnce({ messages: [message(12, true, '첫 번째'), second], hasMore: false });
    openThread();
    fireEvent.click(await screen.findByRole('button', { name: /이전 대화 더 보기/ }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(3));
    expect(api.get.mock.lastCall[1].params.page).toBe(1);
    expect(screen.getAllByTitle(/메일 원본/)[0].getAttribute('srcdoc')).toContain('첫 번째');
    expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull();
});

it('keeps the selected reply between earlier and later pages and requests only its own cursors', async () => {
    const selected = message(12, true, '받은 내용');
    const later = message(13, false, '후속 답장');
    api.get.mockResolvedValueOnce({ messages: [message(12, false, '원본'), selected],
        olderCursor: 35, newerCursor: 36, hasMore: true })
        .mockResolvedValueOnce({ messages: [message(11, true, '앞선 문의')], newerCursor: 34 })
        .mockResolvedValueOnce({ messages: [later], olderCursor: 37 });
    openThread({ back: <button>목록으로</button> });
    const reply = await screen.findByRole('article', { name: '받은 답장' });
    expect(reply).toHaveAttribute('aria-current', 'true');
    const back = screen.getByRole('button', { name: '목록으로' });
    expect(back.nextElementSibling).toBe(within(reply).getByRole('heading', { name: '받은 답장' }));
    fireEvent.click(screen.getByRole('button', { name: '이전 메일 더 보기' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(3));
    expect(api.get.mock.lastCall[1].params).toEqual({ page: 0, focus: true, before: 35 });
    fireEvent.click(screen.getByRole('button', { name: '다음 메일 더 보기' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(4));
    expect(api.get.mock.lastCall[1].params).toEqual({ page: 0, focus: true, after: 36 });
    expect(screen.getAllByRole('article')[2]).toBe(reply);
    expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull();
    const frames = screen.getAllByTitle(/메일 원본/);
    ['앞선 문의', '원본', '받은 내용', '후속 답장'].forEach((body, i) =>
        expect(frames[i].getAttribute('srcdoc')).toContain(body));
});

it('removes already loaded contents when access is revoked while paging forward', async () => {
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '기존 내용')], newerCursor: 42 })
        .mockRejectedValueOnce({ response: { status: 403 } });
    openThread();
    fireEvent.click(await screen.findByRole('button', { name: '다음 메일 더 보기' }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.queryByText('기존 문의')).toBeNull();
});

it('recovers missing HTML automatically and allows external images only in the selected message', async () => {
    const html = '<img src="https://static.example.test/notice.png"><p>합성 문서</p>';
    let finish;
    api.get.mockResolvedValueOnce({ messages: [
        message(12, true, '본문 요약', { html: null, originalAvailable: true }),
        message(13, false, '보낸 내용', { html }),
    ], hasMore: false }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    openThread();
    expect(await screen.findByText('본문 요약')).toBeVisible();
    expect(screen.queryByRole('button', { name: /서식·첨부|누락된 첨부/ })).toBeNull();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    await act(async () => finish({ html, attachments: [] }));
    const frame = await screen.findByTitle('받은 메일 원본');
    expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(frame.getAttribute('srcdoc')).toContain('img-src data: https://static.example.test');
    expect(api.get.mock.lastCall[0]).toBe('/api/admin/mail/received/12/original');
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: /외부 이미지/ })).toBeNull();
    expect(frame.getAttribute('srcdoc')).toContain('https://static.example.test/notice.png');
    expect(screen.getByTitle('보낸 메일 원본').getAttribute('srcdoc')).not.toContain('https://static.example.test');
});

it('only enables remote images for the open design in the active workspace, including a selected sent reply', async () => {
    const html = '<img src="https://assets.example.test/badge.png"><img src="http://blocked.example.test/badge.png">' +
        '<a href="https://links.example.test/">주소 확인</a>';
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '이전 메일', { html }), message(12, false, '답장', { html })] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const view = active => <MemoryRouter><QueryClientProvider client={client}>
        <WorkspaceActivityContext.Provider value={active}>
            <MailThread mailId={12} received={false} formatDate={value => value} />
        </WorkspaceActivityContext.Provider>
    </QueryClientProvider></MemoryRouter>;
    const { rerender } = render(view(false));
    expect(api.get).not.toHaveBeenCalled();
    rerender(view(true));
    const sent = within(await screen.findByRole('article', { name: '보낸 답장' }));
    const source = () => sent.getByTitle('보낸 메일 원본').getAttribute('srcdoc');
    expect(source()).toContain('src="https://assets.example.test/badge.png"');
    expect(source()).not.toContain('blocked.example.test');
    expect(source()).toContain('data-mail-link="0"');
    expect(source()).not.toContain(' href=');
    expect(screen.getByTitle('받은 메일 원본').getAttribute('srcdoc')).not.toContain('assets.example.test');
    fireEvent.click(sent.getByRole('button', { name: 'HTML 태그 보기' }));
    expect(sent.queryByTitle('보낸 메일 원본')).toBeNull();
    fireEvent.click(sent.getByRole('button', { name: '글자로만 보기' }));
    expect(sent.queryByTitle('보낸 메일 원본')).toBeNull();
    fireEvent.click(sent.getByRole('button', { name: '글자로만 보기' }));
    expect(source()).toContain('assets.example.test');
    rerender(view(false));
    expect(source()).not.toContain('assets.example.test');
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('waits for inline attachments before putting a remote URL into the selected frame', async () => {
    const html = '<img src="cid:inline"><img src="https://static.example.test/banner.png">';
    let finish;
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '합성 내용', {
        html, attachments: [{ id: 3, filename: 'photo.png', contentType: 'image/png', size: 3, contentId: 'inline' }],
    })] }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    openThread();
    const frame = await screen.findByTitle('받은 메일 원본');
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(frame.getAttribute('srcdoc')).not.toContain('static.example.test');
    await act(async () => finish(new Blob(['png'], { type: 'image/png' })));
    await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain('data:image/png;base64,cG5n'));
    expect(frame.getAttribute('srcdoc')).toContain('src="https://static.example.test/banner.png"');
    expect(api.get).toHaveBeenCalledTimes(2);
});

it('never falls back to local message contents after an access denial', async () => {
    api.get.mockRejectedValueOnce({ status: 403 });
    openThread();
    await screen.findByText(/다시 시도|권한/);
    expect(screen.queryByText('기존 문의')).toBeNull();
    expect(screen.queryByTitle('받은 메일 원본')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('restores a legacy inline photo from the cached attachment without a duplicate or a second download', async () => {
    const photo = { id: 3, filename: 'photo-1.png', contentType: 'image/png', size: 3 };
    api.get.mockImplementation(async url => {
        if (url.endsWith('/thread')) return { messages: [message(12, true, '이전 메일', {
            html: null, originalAvailable: true, attachments: [photo],
        })], hasMore: false };
        if (url.endsWith('/original')) return { html: '<img src="cid:logo@example.test">', attachments: [],
            storedContentIds: { 3: 'logo@example.test' } };
        return new Blob(['png'], { type: 'image/png' });
    });
    openThread();
    await waitFor(() => expect(screen.getByRole('button', { name: '첨부 사진 크게 보기' })).toBeEnabled());
    await waitFor(() => expect(screen.getByTitle('받은 메일 원본').getAttribute('srcdoc')).toContain('data:image/png;base64,cG5n'));
    expect(screen.getAllByRole('button', { name: '첨부 사진 크게 보기' })).toHaveLength(1);
    expect(api.get).toHaveBeenCalledTimes(3);
});

it('recovers only the missing inline file and keeps stored HTML and files', async () => {
    const id = '0e896658-74e4-486a-9ede-380f68238354';
    const html = '<div class="notice">기존 본문</div><img src="cid:logo&#64;local">';
    const image = { original: true, id, filename: '사진.png', contentType: 'image/png', size: 3, contentId: 'logo@local' };
    const pdf = { id: 5, filename: '기존.pdf', contentType: 'application/pdf', size: 7 };
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '본문', {
        originalAvailable: true, html, attachments: [pdf],
    })] }).mockResolvedValueOnce({ html: '<p>이전 서식</p>', attachments: [image] })
        .mockResolvedValueOnce(new Blob(['png'], { type: 'image/png' }));
    openThread();
    const frame = await screen.findByTitle('받은 메일 원본');
    expect(frame.getAttribute('srcdoc')).toContain('기존 본문');
    await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain('data:image/png;base64,cG5n'), { timeout: 2500 });
    expect(frame.getAttribute('srcdoc')).toContain('기존 본문');
    expect(frame.getAttribute('srcdoc')).not.toContain('이전 서식');
    expect(screen.getByRole('button', { name: '기존.pdf 다운로드' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '사진.png 다운로드' })).toBeEnabled();
    expect(api.get.mock.calls.map(([url]) => url)).toEqual([
        '/api/admin/mail/received/12/thread', '/api/admin/mail/received/12/original',
        '/api/admin/mail/received/12/original/attachments/' + id + '?preview=true',
    ]);
});

it('never fetches the original of an intact message or displays recovery controls', async () => {
    const intact = message(12, true, '기존 본문', { originalAvailable: true });
    api.get.mockResolvedValueOnce({ messages: [intact] });
    openThread();
    expect(await screen.findByTitle('받은 메일 원본')).toBeVisible();
    expect(screen.queryByRole('button', { name: /서식·첨부|누락된 첨부/ })).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(screen.getByTitle('받은 메일 원본').getAttribute('srcdoc')).toContain('기존 본문');
});

it('keeps a recoverable attachment even when the original has no HTML and leaves its download to the user', async () => {
    const id = '0e896658-74e4-486a-9ede-380f68238354';
    const restored = { id, original: true, filename: '원래 첨부.pdf', contentType: 'application/pdf', size: 7 };
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '텍스트만 있는 메일', {
        html: null, originalAvailable: true,
    })] }).mockResolvedValueOnce({ html: null, attachments: [restored] });
    openThread();
    expect(await screen.findByRole('button', { name: '원래 첨부.pdf 다운로드' })).toBeEnabled();
    expect(screen.getByText('텍스트만 있는 메일')).toBeVisible();
    expect(screen.queryByTitle('받은 메일 원본')).toBeNull();
    expect(api.get.mock.calls.map(([url]) => url)).toEqual([
        '/api/admin/mail/received/12/thread', '/api/admin/mail/received/12/original',
    ]);
});

it.each([403, 404, 503])('keeps the stored body and files when the optional original fails with %i', async status => {
    const pdf = { id: 5, filename: '기존.pdf', contentType: 'application/pdf', size: 7 };
    api.get.mockResolvedValueOnce({ messages: [message(12, true, '남은 본문', {
        html: null, originalAvailable: true, attachments: [pdf],
    })] }).mockRejectedValueOnce({ response: { status } });
    openThread();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(api.get.mock.lastCall[0]).toBe('/api/admin/mail/received/12/original');
    expect(screen.getByText('남은 본문')).toBeVisible();
    expect(screen.getByRole('button', { name: '기존.pdf 다운로드' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /서식·첨부|누락된 첨부|다시 불러오기/ })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/원본을 찾을/)).toBeNull();
});

it.each([true, false])('places attachments after time and groups all three body tools before mail actions (inbox %s)', async received => {
    const onTrash = vi.fn();
    const photo = { id: 3, filename: '사진.png', contentType: 'image/png', size: 3, contentId: '<logo@local>' };
    const pdf = { id: 5, filename: '안내.pdf', contentType: 'application/pdf', size: 7 };
    api.get.mockResolvedValueOnce({ messages: [message(12, received, '본문', {
        html: '<img src="cid:logo%40local">', originalAvailable: true, status: 'PENDING', attachments: [photo, pdf],
    })] }).mockResolvedValueOnce(new Blob(['png'], { type: 'image/png' }));
    openThread({ received, onTrash });
    const info = (await screen.findByText('첨부 파일')).closest('.reserve-detail-info-rows');
    const time = within(info).getByText(received ? '받은 시간' : '보낸 시간');
    const row = time.parentElement.nextElementSibling.nextElementSibling;
    expect(row.querySelector('.anticon-paper-clip svg')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: '안내.pdf 미리보기' })).toBeEnabled();
    expect(within(row).getByRole('button', { name: '안내.pdf' })).toHaveClass('reserve-text-link');
    expect(within(row).getByRole('button', { name: '안내.pdf 다운로드' })).toBeEnabled();
    await waitFor(() => expect(within(row).getByRole('button', { name: '첨부 사진 크게 보기' }).querySelector('img'))
        .toHaveAttribute('src', 'data:image/png;base64,cG5n'));
    const actions = within(screen.getByRole('group', { name: '선택한 메일 작업' })).getAllByRole('button');
    expect(actions).toHaveLength(received ? 5 : 4);
    for (const button of actions) {
        expect(button).toHaveClass('reserve-icon-tool');
        expect(button).toHaveAttribute('data-icon-kind', 'tool');
        expect(button).toHaveTextContent(/^$/);
        expect(button.closest('.reserve-icon-tool-wrapper')).toHaveAttribute('data-reserve-tooltip-trigger');
    }
    for (const [index, label] of ['본문 텍스트 복사', '글자로만 보기', 'HTML 태그 보기'].entries()) {
        expect(actions[index]).toHaveAccessibleName(label);
        expect(actions[index].querySelector('svg')).toBeInTheDocument();
    }
    if (received) {
        expect(actions.at(-2)).toHaveAccessibleName('답변하기');
        expect(actions.at(-2).querySelector('.anticon-rollback[aria-hidden="true"] svg')).toBeInTheDocument();
    }
    expect(actions.at(-1)).toHaveAccessibleName('휴지통');
    expect(actions.at(-1).querySelector('.anticon-delete[aria-hidden="true"] svg')).toBeInTheDocument();
    fireEvent.click(actions.at(-1));
    expect(onTrash).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 12, received }));
    expect(api.get.mock.calls.map(([url]) => url)).toEqual([
        '/api/admin/mail/' + (received ? 'received' : 'sent') + '/12/thread',
        '/api/admin/mail/' + (received ? 'received' : 'sent') + '/12/attachments/3?preview=true',
    ]);
});
