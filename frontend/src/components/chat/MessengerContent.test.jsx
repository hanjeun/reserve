import React, { Profiler } from 'react';
import process from 'node:process';
import api from '../../api/axios';
import { streamLocalAiTurn } from '../../api/localAiStream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import MessengerContent from './MessengerContent';
import { chatService } from '../../services';
import attachmentService from '../../services/chatService';
import storeService from '../../services/storeService';
import useAuthStore from '../../store/useAuthStore';
import * as diskCache from '../../utils/chatAttachmentDiskCache';
import * as imageCache from '../../utils/chatImageCache';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';

vi.mock('../../api/localAiStream', () => ({ streamLocalAiTurn: vi.fn() }));

const { profileMessages } = vi.hoisted(() => ({ profileMessages: vi.fn() }));
vi.mock('./ChatBubbleList', async importOriginal => {
    const { default: ChatBubbleList } = await importOriginal();
    return { default: props => <Profiler id="말풍선 목록" onRender={profileMessages}><ChatBubbleList {...props} /></Profiler> };
});

vi.mock('../../services/storeService', () => ({ default: { getStores: vi.fn() } }));
vi.mock('../../services/chatService', async importOriginal => {
    const { default: service } = await importOriginal();
    return { default: { ...service, getImageConfig: vi.fn(), getFile: vi.fn() } };
});

vi.mock('../../services', () => ({
    chatService: {
        search: vi.fn(),
        getUnread: vi.fn().mockResolvedValue({ messages: 0, notifications: 0 }),
        getReservationNotifications: vi.fn(),
        readReservationNotifications: vi.fn(),
        getSearchContext: vi.fn(),
        listConversations: vi.fn(),
        listStoreInbox: vi.fn(),
        getSupport: vi.fn(),
        sendSupport: vi.fn(),
        sendReply: vi.fn(),
        sendImage: vi.fn(),
        sendFile: vi.fn(),
        getStore: vi.fn(),
        sendStore: vi.fn(),
        openDirectRoom: vi.fn(),
        sendDirect: vi.fn(),
        getStoreInboxRoom: vi.fn(),
        sendStoreInbox: vi.fn(),
        listAdminSupportInbox: vi.fn(),
        getAdminSupportRoom: vi.fn(),
        pollAdminSupportRoom: vi.fn(),
        sendAdminSupportRoom: vi.fn(),
        markAdminSupportRead: vi.fn(),
        pollRoom: vi.fn(),
        pollRetractions: vi.fn(),
        getHistory: vi.fn(),
        markRead: vi.fn(),
        setBlocked: vi.fn(),
        setHidden: vi.fn(),
        leave: vi.fn(),
        reportConversation: vi.fn(),
    },
}));

const page = (content = []) => ({
    content,
    page: { number: 0, totalPages: 1, totalElements: content.length },
});

const profileLongChats = process.env.RESERVE_CHAT_PROFILE === 'true';

const finishThreadAnimation = thread => {
    const animationName = thread.closest('.reserve-messenger').classList.contains('is-returning-to-list')
        ? 'reserve-messenger-thread-back-out' : 'reserve-messenger-thread-in';
    // AnimationEvent가 없는 jsdom에서 React는 접두사가 붙은 이벤트를 구독할 수 있다.
    for (const type of ['animationend', 'webkitAnimationEnd']) {
        fireEvent(thread, Object.assign(new Event(type, { bubbles: true }), { animationName }));
    }
};

const renderMessenger = (props = {}) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    return render(
        <QueryClientProvider client={client}>
            <AntApp>
                <MemoryRouter initialEntries={['/messages']}>
                    <MessengerContent {...props} />
                </MemoryRouter>
            </AntApp>
        </QueryClientProvider>,
    );
};

describe('MessengerContent', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        streamLocalAiTurn.mockReset();
        attachmentService.getImageConfig.mockResolvedValue({ enabled: false });
        localStorage.removeItem('reserve:notification-conversation-hidden:v1:7');
        storeService.getStores.mockReset().mockResolvedValue(page());
        chatService.search.mockResolvedValue({ conversations: [], messages: [], moreConversations: false, moreMessages: false, page: 0 });
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
        Element.prototype.scrollIntoView = vi.fn();
        useAuthStore.setState({
            user: { id: 7, role: 'USER', name: '회원7', email: 'member7@example.com' },
            isLoggedIn: true,
        });
        useMessengerStore.setState({
            open: false,
            view: 'conversations',
            activeThread: true,
            drafts: {},
            mutedRoomIds: new Set(),
            selection: { kind: 'support' },
            storeSearch: null,
            sessionIdentity: messengerIdentityOf(useAuthStore.getState()),
        });
        chatService.listConversations.mockResolvedValue(page());
        chatService.listStoreInbox.mockResolvedValue(page());
        chatService.listAdminSupportInbox.mockResolvedValue(page());
        chatService.pollAdminSupportRoom.mockResolvedValue([]);
        chatService.markAdminSupportRead.mockResolvedValue({});
        chatService.pollRoom.mockResolvedValue([]);
        chatService.pollRetractions.mockResolvedValue({ messages: [], nextRevision: 0 });
        chatService.markRead.mockResolvedValue({});
        chatService.setBlocked.mockResolvedValue({ blocked: false, blockedByMe: false });
        chatService.setHidden.mockResolvedValue(null);
        chatService.getReservationNotifications.mockResolvedValue({ items: [], nextBefore: null });
        chatService.reportConversation.mockResolvedValue({ id: 5, status: 'OPEN' });
        chatService.getSupport.mockResolvedValue({
            roomId: 1,
            type: 'SUPPORT',
            title: 'RESERVE 고객지원',
            viewerRole: 'MEMBER',
            canSend: true,
            messages: [],
        });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('opens the ordinary conversation list from privacy without opening a room', async () => {
        useMessengerStore.setState({ view: 'settings', activeThread: false });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(screen.getByRole('button', { name: '대화 기록 보기' }));
        await waitFor(() => expect(useMessengerStore.getState()).toMatchObject({ view: 'conversations', activeThread: false }));
        expect(chatService.getSupport).not.toHaveBeenCalled();
    });

    it('reads only expanded attachment storage, confirms clearing and verifies the member total', async () => {
        const read = vi.spyOn(diskCache, 'readChatAttachmentUsage').mockResolvedValueOnce({ count: 2, bytes: 2048 })
            .mockResolvedValue({ count: 0, bytes: 0 });
        const clear = vi.spyOn(diskCache, 'clearMemberChatAttachments').mockResolvedValue();
        const memory = vi.spyOn(imageCache, 'clearChatImageCache').mockImplementation(() => {});
        useMessengerStore.setState({ view: 'settings', activeThread: false });
        renderMessenger({ surface: 'panel' });
        expect(read).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '첨부파일 캐시' }));
        expect(await screen.findByText(/사진·문서 2개 · 2 KB/)).toBeInTheDocument();
        expect(read).toHaveBeenCalledWith(7);
        fireEvent.click(screen.getByRole('button', { name: '캐시 비우기' }));
        const confirm = await screen.findByRole('button', { name: '비우기' });
        expect(clear).not.toHaveBeenCalled();
        expect(memory).not.toHaveBeenCalled();
        fireEvent.click(confirm);
        await waitFor(() => expect(clear).toHaveBeenCalledExactlyOnceWith(7));
        expect(memory).toHaveBeenCalledOnce();
        expect(await screen.findByText(/사진·문서 0개 · 0 B/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '캐시 비우기' })).toBeDisabled();
    });

    it('allows a failed storage read to retry and cancels a pending clear when the session ends', async () => {
        const read = vi.spyOn(diskCache, 'readChatAttachmentUsage').mockResolvedValueOnce(null).mockResolvedValue({ count: 1, bytes: 12 });
        const clear = vi.spyOn(diskCache, 'clearMemberChatAttachments').mockResolvedValue();
        useMessengerStore.setState({ view: 'settings', activeThread: false });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(screen.getByRole('button', { name: '첨부파일 캐시' }));
        fireEvent.click(await screen.findByRole('button', { name: '다시 확인' }));
        fireEvent.click(await screen.findByRole('button', { name: '캐시 비우기' }));
        const confirm = await screen.findByRole('button', { name: '비우기' });
        expect(read).toHaveBeenCalledTimes(2);
        try {
            act(() => useAuthStore.setState({ isLoggingOut: true }));
            expect(screen.getByText('로그인 상태를 확인해 주세요.')).toBeInTheDocument();
            await waitFor(() => expect(confirm).not.toBeInTheDocument());
            expect(clear).not.toHaveBeenCalled();
        } finally { act(() => useAuthStore.setState({ isLoggingOut: false })); }
    });

    it('hides the old direct heading and profile link when the room refuses a fresh read', async () => {
        useMessengerStore.setState({ selection: { kind: 'direct', roomId: 55 } });
        chatService.listConversations.mockResolvedValue(page([{ type: 'DIRECT', roomId: 55, viewerRole: 'MEMBER',
            counterpartName: '이전 대화 상대', counterpartPublicProfileId: '00000000-0000-4000-8000-000000000009' }]));
        chatService.openDirectRoom.mockRejectedValue({ status: 403 });
        const { container } = renderMessenger();
        const thread = container.querySelector('.reserve-messenger-thread');
        await waitFor(() => expect(chatService.openDirectRoom).toHaveBeenCalledOnce());
        expect(await within(thread).findByText('대화를 불러오지 못했어요.')).toBeInTheDocument();
        expect(thread.querySelector('a[href^="/profile/"]')).toBeNull();
        expect(within(thread).getByRole('link', { name: '보관 정책 보기' })).toHaveAttribute('href', '/privacy');
        expect(within(thread).queryByText('이전 대화 상대')).toBeNull();
        expect(chatService.pollRoom).not.toHaveBeenCalled();
    });

    it.each(['MEMBER', 'OWNER'])('opens and sends in a direct conversation as the server-assigned %s reader', async viewerRole => {
        const id = '00000000-0000-4000-8000-000000000009';
        const other = viewerRole === 'OWNER' ? 'MEMBER' : 'OWNER';
        const createdAt = new Date().toISOString();
        chatService.openDirectRoom.mockResolvedValue({ roomId: 55, type: 'DIRECT', viewerRole, canSend: true,
            title: '예시 대화 상대', counterpartPublicProfileId: id, messages: [] });
        chatService.sendDirect.mockResolvedValue({ id: 81, content: '새 개인 메시지', senderRole: viewerRole, createdAt });
        vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        renderMessenger({ initialSelection: { kind: 'direct', roomId: 55 } });
        const link = await screen.findByRole('link', { name: '예시 대화 상대' });
        expect(link).toHaveAttribute('href', '/profile/' + id);
        expect(link).toHaveAccessibleDescription('공개 프로필로 이동');
        expect(screen.queryByLabelText(/첨부할 (사진|파일) 선택/)).toBeNull();
        expect(attachmentService.getImageConfig).not.toHaveBeenCalled();
        fireEvent.change(screen.getByRole('textbox', { name: '메시지 입력' }), { target: { value: '새 개인 메시지' } });
        fireEvent.click(screen.getByRole('button', { name: '보내기', exact: true }));
        await waitFor(() => expect(chatService.sendDirect).toHaveBeenCalledWith(55, '새 개인 메시지',
            expect.any(String), expect.objectContaining({ signal: expect.anything() })));
        expect(await screen.findByText('새 개인 메시지')).toBeInTheDocument();
        chatService.pollRoom.mockResolvedValueOnce([{ id: 82, content: '받은 개인 메시지', senderRole: other, createdAt }]);
        act(() => window.dispatchEvent(new Event('focus')));
        expect(await screen.findByText('받은 개인 메시지')).toBeInTheDocument();
        await waitFor(() => expect(chatService.markRead).toHaveBeenCalledWith(55, viewerRole, 82));
        expect(chatService.sendSupport).not.toHaveBeenCalled();
        expect(chatService.sendStoreInbox).not.toHaveBeenCalled();
    });

    it('사진과 본문을 밀면 기존 초안을 지키고 마지막 답장 대상의 ID만 전송해요', async () => {
        const createdAt = new Date().toISOString();
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true, messageRepliesEnabled: true,
            messages: [
                { id: 21, senderRole: 'ADMIN', content: '예약 사진을 확인해주세요.', createdAt },
                { id: 22, senderRole: 'ADMIN', content: '', imageUrl: '/api/chat/images/22', createdAt },
            ],
        });
        chatService.sendReply.mockResolvedValueOnce({ id: 23, senderRole: 'MEMBER', content: '확인했어요.', replyToMessageId: 22, createdAt });
        const { container } = renderMessenger();
        const text = await screen.findByText('예약 사진을 확인해주세요.');
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        const touch = clientX => [{ identifier: 1, clientX, clientY: 90 }];
        const swipe = element => {
            fireEvent.touchStart(element, { touches: touch(100) });
            fireEvent.touchMove(element, { touches: touch(160) });
            fireEvent.touchEnd(element, { touches: [], changedTouches: touch(164) });
        };
        fireEvent.change(input, { target: { value: '확인했어요.' } });
        swipe(text);
        expect(input).toHaveFocus();
        expect(container.querySelector('.reserve-chat-reply-draft')).toHaveTextContent('예약 사진을 확인해주세요.');
        fireEvent.click(screen.getByRole('button', { name: '답장 취소' }));
        expect(input).toHaveValue('확인했어요.');
        expect(container.querySelector('.reserve-chat-reply-draft')).toBeNull();
        swipe(container.querySelector('.reserve-chat-image-message'));
        expect(container.querySelector('.reserve-chat-reply-draft')).toHaveTextContent('사진');
        expect(chatService.sendReply).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '보내기', exact: true }));
        await waitFor(() => expect(chatService.sendReply).toHaveBeenCalledExactlyOnceWith(
            1, '확인했어요.', expect.any(String), 22, 'MEMBER', expect.any(Object)));
        await waitFor(() => expect(container.querySelector('.reserve-chat-reply-draft')).toBeNull());
        expect(screen.getByRole('button', { name: '원본 메시지 보기' })).toHaveTextContent('사진');
        expect(chatService.sendSupport).not.toHaveBeenCalled();
    });

    it('서버가 답장 지원을 알리지 않은 대화는 원래 전송 동작을 유지해요', async () => {
        const createdAt = new Date().toISOString();
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true,
            messages: [{ id: 35, senderRole: 'ADMIN', content: '이전 대화', createdAt }],
        });
        chatService.sendSupport.mockResolvedValueOnce({ id: 36, senderRole: 'MEMBER', content: '일반 전송', createdAt });
        renderMessenger();
        const text = await screen.findByText('이전 대화');
        expect(text.closest('[data-message-id]')).not.toHaveAttribute('data-replyable');
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        fireEvent.change(input, { target: { value: '일반 전송' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() => expect(chatService.sendSupport).toHaveBeenCalledTimes(1));
        expect(chatService.sendReply).not.toHaveBeenCalled();
    });

    it('uses one local queue for picker, clipboard and files dropped on the thread, then restores only the unsent files', async () => {
        attachmentService.getImageConfig.mockResolvedValue({ enabled: true, documentsEnabled: true });
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local-photo');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const photo = new File(['photo'], 'photo.png', { type: 'image/png' });
        const note = new File(['설명'], 'note.txt', { type: 'text/plain' });
        const pdf = new File(['%PDF-1.7'], 'guide.pdf', { type: 'application/pdf' });
        const createdAt = new Date().toISOString();
        let confirmPhoto;
        chatService.sendImage.mockImplementationOnce(() => new Promise(resolve => { confirmPhoto = resolve; }));
        chatService.sendFile.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({
            id: 9, senderRole: 'MEMBER', content: '', fileUrl: '/api/chat/files/9', fileName: note.name, fileBytes: note.size, createdAt,
        }).mockResolvedValueOnce({
            id: 10, senderRole: 'MEMBER', content: '', fileUrl: '/api/chat/files/10', fileName: pdf.name, fileBytes: pdf.size, createdAt,
        });
        const { container } = renderMessenger();
        const attach = await screen.findByRole('button', { name: '채팅 입력 도구' });
        await waitFor(() => expect(screen.getByLabelText('첨부할 파일 선택')).toBeEnabled());
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        const thread = container.querySelector('.reserve-messenger-thread');
        const body = thread.querySelector('.reserve-messenger-thread-body');
        fireEvent.change(input, { target: { value: '첨부 자료예요.' } });
        fireEvent.change(screen.getByLabelText('첨부할 파일 선택'), { target: { files: [photo] } });
        expect(fireEvent.paste(input, { clipboardData: { items: [{ kind: 'file', getAsFile: () => note }] } })).toBe(false);
        expect(fireEvent.paste(input, { clipboardData: { types: ['text/plain'], items: [] } })).toBe(true);
        fireEvent.dragOver(body, { dataTransfer: { types: ['Files'] } });
        expect(thread).toHaveAttribute('data-file-over', 'true');
        expect(fireEvent.drop(body, { dataTransfer: { files: [pdf] } })).toBe(false);
        expect(thread).not.toHaveAttribute('data-file-over');
        const group = container.querySelector('.reserve-chat-composer-attachments');
        expect(group).toHaveAttribute('data-expanded', 'true');
        expect(group.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect([...group.querySelectorAll('button[aria-label*="제거"]')].map(button => button.getAttribute('aria-label')))
            .toEqual(['첨부 사진 제거: photo.png', '첨부 파일 제거: note.txt', '첨부 파일 제거: guide.pdf']);
        expect(attach).toBeEnabled();
        expect(screen.getByLabelText('첨부할 파일 선택')).toBeDisabled();
        fireEvent.click(attach);
        expect(await screen.findByRole('menuitem', { name: '파일 선택' })).toHaveAttribute('aria-disabled', 'true');
        const emojiChoice = screen.getByRole('menuitem', { name: '이모지 선택' });
        expect(emojiChoice).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.keyDown(emojiChoice, { key: 'Escape' });
        fireEvent.drop(body, { dataTransfer: { files: [new File(['extra'], 'extra.txt', { type: 'text/plain' })] } });
        expect(screen.getByText('첨부는 3개까지 할 수 있어요.')).toBeInTheDocument();
        expect(chatService.sendImage).not.toHaveBeenCalled();
        expect(chatService.sendFile).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: '보내기', exact: true }));
        const pending = [...body.querySelectorAll('.reserve-chat-attachment-row[aria-busy="true"]')];
        expect(pending).toHaveLength(3);
        expect(await within(pending[0]).findByAltText('전송한 사진 미리보기')).toHaveAttribute('src', 'blob:local-photo');
        expect(within(pending[1]).getByRole('button', { name: 'note.txt' })).toBeDisabled();
        expect(within(pending[2]).getByRole('button', { name: 'guide.pdf' })).toBeDisabled();
        expect(chatService.sendFile).not.toHaveBeenCalled();
        await act(async () => confirmPhoto({ id: 8, senderRole: 'MEMBER', content: '첨부 자료예요.', createdAt }));
        await waitFor(() => expect(chatService.sendFile).toHaveBeenCalledTimes(1));
        expect(chatService.sendImage).toHaveBeenCalledWith(1, photo, '첨부 자료예요.', expect.stringMatching(/^attachments_/), expect.any(Object));
        expect(chatService.sendFile.mock.calls[0].slice(0, 3)).toEqual([1, note, '']);
        const firstFileId = chatService.sendFile.mock.calls[0][3];
        await waitFor(() => expect(screen.getByRole('button', { name: '첨부 파일 제거: guide.pdf' })).toBeEnabled());
        expect(attach).toBeEnabled();
        expect(screen.getByLabelText('첨부할 파일 선택')).toBeEnabled();
        await waitFor(() => expect(screen.queryByRole('button', { name: '첨부 사진 제거: photo.png' })).toBeNull());
        expect(input).toHaveValue('');
        fireEvent.click(screen.getByRole('button', { name: '보내기', exact: true }));
        expect(await screen.findByRole('button', { name: '파일 내려받기: guide.pdf' })).toBeInTheDocument();
        expect(chatService.sendFile.mock.calls[1].slice(0, 4)).toEqual([1, note, '', firstFileId]);
        expect(chatService.sendFile.mock.calls[2].slice(0, 3)).toEqual([1, pdf, '']);
        expect(chatService.sendImage).toHaveBeenCalledTimes(1);
        expect(group).not.toHaveAttribute('data-expanded');
        expect(attachmentService.getFile).not.toHaveBeenCalled();
        attachmentService.getFile.mockResolvedValueOnce({ blob: new Blob(['%PDF-1.7'], { type: 'application/octet-stream' }) });
        const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        fireEvent.click(screen.getByRole('button', { name: '파일 내려받기: guide.pdf' }));
        await waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(download.mock.instances[0].download).toBe('guide.pdf');
        expect(attachmentService.getFile).toHaveBeenCalledWith('/api/chat/files/10', expect.any(AbortSignal));
    });

    it('drags a photo from its delete half without deleting it and sends in the new order', async () => {
        attachmentService.getImageConfig.mockResolvedValue({ enabled: true });
        const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation(file => `blob:${file.name}`);
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const photos = ['first.png', 'second.png'].map(name => new File(['photo'], name, { type: 'image/png' }));
        chatService.sendImage.mockResolvedValueOnce({ id: 8, senderRole: 'MEMBER', createdAt: new Date().toISOString() })
            .mockResolvedValueOnce({ id: 9, senderRole: 'MEMBER', createdAt: new Date().toISOString() });
        const { container } = renderMessenger();
        await waitFor(() => expect(screen.getByLabelText('첨부할 사진 선택')).toBeEnabled());
        fireEvent.change(screen.getByLabelText('첨부할 사진 선택'), { target: { files: photos } });
        const items = () => Array.from(container.querySelectorAll('.reserve-chat-sortable-photo'));
        const [first, second] = items();
        const remove = within(first).getByRole('button', { name: '첨부 사진 제거: first.png' });
        const image = await within(first).findByAltText('첨부 사진');
        const measure = HTMLElement.prototype.getBoundingClientRect;
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
            const index = items().indexOf(this);
            if (index < 0) return measure.call(this);
            const x = index * 128;
            return { x, y: 0, left: x, top: 0, width: 120, height: 64, right: x + 120, bottom: 64 };
        });
        const touch = (clientX, clientY = 32) => [{ identifier: 1, clientX, clientY, target: remove }];
        fireEvent.touchStart(remove, { touches: touch(100), changedTouches: touch(100) });
        expect(first).not.toHaveClass('is-dragging');
        await waitFor(() => expect(first).toHaveClass('is-dragging'));
        fireEvent.touchMove(remove, { touches: touch(228, 144), changedTouches: touch(228, 144) });
        await waitFor(() => expect(second.style.transform).toMatch(/translate3d\(-128px,/));
        expect(first.style.transform).toBe('translate3d(128px, 0px, 0)');
        fireEvent.touchEnd(remove, { touches: [], changedTouches: touch(228, 144) });
        fireEvent.click(remove, { detail: 1 });
        await waitFor(() => expect(items()).toEqual([second, first]));
        expect(remove).toBeEnabled();
        expect(within(first).getByAltText('첨부 사진')).toBe(image);
        expect(createUrl).toHaveBeenCalledTimes(2);

        await userEvent.setup({ delay: 60 }).click(screen.getByRole('button', { name: '보내기', exact: true }));
        await waitFor(() => expect(chatService.sendImage).toHaveBeenCalledTimes(2));
        expect(chatService.sendImage.mock.calls.map(([, file]) => file)).toEqual([photos[1], photos[0]]);
    });

    it.each(['send', 'changed', 'cancel', 'revoked'])('drafts only for the chosen room and checks the confirmed reply (%s)', async mode => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        const createdAt = new Date().toISOString();
        const room = { roomId: 55, type: 'DIRECT', viewerRole: 'OWNER', canSend: true, title: '동행인',
            messages: [{ id: 10, content: '토요일에 볼까요?', senderRole: 'MEMBER', createdAt },
                { id: 11, content: '오후 3시는 어때요?', senderRole: 'MEMBER', createdAt }] };
        chatService.listConversations.mockResolvedValue(page([55, 56].map(roomId => ({
            type: 'DIRECT', roomId, viewerRole: 'OWNER', counterpartName: roomId === 55 ? '동행인' : '다른 친구', unread: 1,
        }))));
        chatService.openDirectRoom.mockResolvedValue(room);
        chatService.sendDirect.mockResolvedValue({ id: 12, senderRole: 'OWNER', content: '확인한 답장', createdAt });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        if (mode === 'changed') {
            streamLocalAiTurn.mockResolvedValueOnce({ message: '대화를 선택해 주세요.', controls: { kind: 'reply' }, privateData: true });
            fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }), { target: { value: '답장 초안 만들어줘' } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
            await screen.findByText('대화를 선택해 주세요.');
            expect(streamLocalAiTurn).toHaveBeenCalledOnce();
            streamLocalAiTurn.mockClear();
        } else fireEvent.click(await screen.findByRole('button', { name: 'AI 대화 관리' }));
        fireEvent.click(await screen.findByText('답장할 대화 선택'));
        await screen.findByText(/답장할 대화를 선택해 주세요/);
        expect(chatService.openDirectRoom).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByText('동행인'));
        const field = await screen.findByRole('textbox', { name: '답장 초안' }, { timeout: 3000 });
        expect(field.value).toContain('토요일 오후 3시');
        expect(chatService.openDirectRoom).toHaveBeenCalledWith(55);
        expect(chatService.openDirectRoom).not.toHaveBeenCalledWith(56);
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
        expect(chatService.sendDirect).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: '확인한 답장' } });
        const dialog = within(field.closest('[role="dialog"]'));
        if (mode === 'changed') chatService.openDirectRoom.mockResolvedValue({ ...room, messages: [...room.messages,
            { id: 12, content: '다음에 봐요', senderRole: 'MEMBER', createdAt }] });
        if (mode === 'revoked') chatService.openDirectRoom.mockRejectedValueOnce({ status: 403 });
        const submit = dialog.getByRole('button', { name: mode === 'cancel' ? '취소' : '확인 후 전송' });
        fireEvent.click(submit);
        if (mode === 'send') {
            fireEvent.click(submit);
            await waitFor(() => expect(chatService.sendDirect).toHaveBeenCalledTimes(1));
            expect(chatService.sendDirect).toHaveBeenCalledWith(55, '확인한 답장', expect.any(String), expect.anything());
        } else {
            if (mode === 'changed') await dialog.findByText(/대화가 바뀌었어요/);
            if (mode === 'revoked') await dialog.findByText(/최신 대화를 확인하지 못했어요/);
            expect(chatService.sendDirect).not.toHaveBeenCalled();
        }
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it('reads browser preferences, waits for confirmation and opens unread conversations without marking a room read', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        const old = localStorage.getItem('reserve:chat-color');
        const target = old === 'rose' ? 'violet' : 'rose';
        const send = streamLocalAiTurn
            .mockResolvedValueOnce({ message: '이 브라우저의 설정이에요.', privateData: true, controls: { kind: 'read', setting: 'all' } })
            .mockResolvedValueOnce({ message: '바꿀까요?', privateData: true, controls: { kind: 'change', setting: 'bubble', value: target, expiresAt: Date.now() + 300000 } })
            .mockResolvedValueOnce({ message: '안 읽은 메시지 2개가 있어요.', privateData: true, controls: { kind: 'unread' } });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const ask = text => {
            fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }), { target: { value: text } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        try {
            ask('내 설정 보여줘');
            expect(await screen.findByText(/^계절 효과 · /)).toBeVisible();
            ask('말풍선 색 바꿔줘');
            const confirm = await screen.findByRole('button', { name: '적용하기' });
            expect(localStorage.getItem('reserve:chat-color')).toBe(old);
            fireEvent.click(confirm);
            await screen.findByText(/설정을 변경했어요/);
            expect(localStorage.getItem('reserve:chat-color')).toBe(target);
            expect(screen.queryByRole('button', { name: '적용하기' })).toBeNull();
            ask('안 읽은 메시지 보여줘');
            fireEvent.click(await screen.findByRole('button', { name: '안 읽은 대화 보기' }));
            await waitFor(() => expect(useMessengerStore.getState().view).toBe('conversations'));
            expect(useMessengerStore.getState().activeThread).toBe(false);
            expect(chatService.markRead).not.toHaveBeenCalled();
            expect(send.mock.calls[2][0].previous).toBeUndefined();
        } finally {
            if (old === null) localStorage.removeItem('reserve:chat-color');
            else localStorage.setItem('reserve:chat-color', old);
            act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'reserve:chat-color', storageArea: localStorage })));
        }
    });

    it('omits the reservation bell on home and keeps it in the conversations list', async () => {
        useMessengerStore.getState().showHome();
        renderMessenger({ surface: 'page', onClose: vi.fn() });
        expect(screen.queryByRole('button', { name: '알림 보기' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '메시지 닫기' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '대화', exact: true }));
        const shortcut = await screen.findByRole('button', { name: '알림 대화 숨기기' });
        const notificationId = shortcut.getAttribute('aria-controls');
        expect(document.getElementById(notificationId)).toHaveAttribute('data-enter-motion', 'none');
        fireEvent.click(screen.getByRole('button', { name: '홈', exact: true }));
        fireEvent.click(screen.getByRole('button', { name: '대화', exact: true }));
        expect(document.getElementById(notificationId)).toHaveAttribute('data-enter-motion', 'none');
    });

    it.each(profileLongChats ? [50, 200, 500] : [50])(
        'keeps %i loaded messages out of draft updates and sends the current text', async count => {
            const createdAt = new Date().toISOString();
            chatService.getSupport.mockResolvedValue({ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true,
                messages: Array.from({ length: count }, (_, i) => ({ id: i + 1, senderRole: 'ADMIN', content: `이전 ${i + 1}`, createdAt })) });
            chatService.sendSupport.mockResolvedValue({ id: count + 1, senderRole: 'MEMBER', content: '보낼 메시지 8', createdAt });
            renderMessenger();
            await screen.findByText(`이전 ${count}`);
            const input = screen.getByRole('textbox');
            const mount = profileMessages.mock.calls.find(([, phase]) => phase === 'mount')?.[2];
            expect(mount).toBeDefined();
            profileMessages.mockClear();

            for (let i = 1; i <= 8; i += 1) fireEvent.change(input, { target: { value: `보낼 메시지 ${i}` } });
            const updates = profileMessages.mock.calls.map(([, , duration]) => duration).toSorted((a, b) => a - b);
            if (profileLongChats) {
                console.info(`Chat profile: ${count} messages, mount ${mount.toFixed(1)} ms, ${updates.length} list updates while typing, median ${(updates[Math.floor(updates.length / 2)] ?? 0).toFixed(1)} ms`);
            }
            expect(updates).toHaveLength(0);

            fireEvent.click(screen.getByRole('button', { name: '보내기', exact: true }));
            await waitFor(() => expect(chatService.sendSupport).toHaveBeenCalledTimes(1));
            expect(chatService.sendSupport.mock.calls[0][0]).toBe('보낼 메시지 8');
            expect(input).toHaveValue('');
        },
    );

    it.skipIf(!profileLongChats)('keeps the scroll anchor when 50 earlier messages are prepended to a long thread', async () => {
        const createdAt = new Date().toISOString();
        const messagesFrom = (start, count) => Array.from({ length: count }, (_, i) => ({
            id: start + i, senderRole: 'ADMIN', content: `이전 ${start + i}`, createdAt,
        }));
        chatService.getSupport.mockResolvedValue({ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 51, messages: messagesFrom(51, 450) });
        chatService.getHistory.mockResolvedValue({ messages: messagesFrom(1, 50), hasMore: false });
        const { container } = renderMessenger();
        await screen.findByText('이전 500');
        const body = container.querySelector('.reserve-messenger-thread-body');
        Object.defineProperty(body, 'scrollHeight', { get: () => body.querySelectorAll('[data-message-id]').length * 36 });
        body.scrollTop = 180;
        profileMessages.mockClear();

        fireEvent.click(screen.getByRole('button', { name: '이전 메시지 보기' }));
        await screen.findByText('이전 1');
        expect(chatService.getHistory).toHaveBeenCalledExactlyOnceWith(1, 51, 50);
        expect(body.scrollTop).toBe(180 + 50 * 36);
        expect(body.querySelectorAll('[data-message-id]')).toHaveLength(500);
        const total = profileMessages.mock.calls.reduce((sum, [, , duration]) => sum + duration, 0);
        console.info(`Chat profile: prepend 50 to 450 messages, ${profileMessages.mock.calls.length} list updates, ${total.toFixed(1)} ms total`);
    }, 20_000);

    it('slides the notification row out and restores it with the same bell control', async () => {
        useMessengerStore.getState().showConversations();
        const { container } = renderMessenger({ surface: 'panel' });
        const notificationRow = /^RESERVE 알림\s*예약 상태, 일정과 공지/;
        expect(screen.getByRole('button', { name: notificationRow })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '알림 대화 숨기기' }));
        const shortcut = screen.getByRole('button', { name: '알림 대화 표시하기' });
        const rowMotion = document.getElementById(shortcut.getAttribute('aria-controls'));
        expect(rowMotion).toHaveAttribute('data-closing', 'true');
        expect(rowMotion).toHaveAttribute('inert');
        expect(screen.queryByRole('button', { name: notificationRow })).not.toBeInTheDocument();
        expect(localStorage.getItem('reserve:notification-conversation-hidden:v1:7')).toBe('true');
        expect(chatService.readReservationNotifications).not.toHaveBeenCalled();
        expect(chatService.setHidden).not.toHaveBeenCalled();
        await waitFor(() => expect(rowMotion).toHaveAttribute('hidden'));
        fireEvent.click(shortcut);
        expect(screen.getByRole('button', { name: '알림 대화 숨기기' })).toBe(shortcut);
        expect(rowMotion).not.toHaveAttribute('data-enter-motion');
        expect(chatService.getReservationNotifications).not.toHaveBeenCalled();
        const restoredRow = screen.getByRole('button', { name: notificationRow });
        fireEvent.click(restoredRow);
        const thread = container.querySelector('.reserve-messenger-thread');
        expect(await screen.findByRole('region', { name: 'RESERVE 알림' })).toBeInTheDocument();
        finishThreadAnimation(thread);
        fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        finishThreadAnimation(thread);
        await waitFor(() => expect(screen.getByRole('button', { name: notificationRow })).toHaveFocus());
        fireEvent.click(screen.getByRole('button', { name: '알림 대화 숨기기' }));
        fireEvent.click(screen.getByRole('button', { name: '숨긴 대화 보기' }));
        expect(screen.getByRole('button', { name: notificationRow })).toBeInTheDocument();
        expect(screen.queryByText('숨긴 대화가 없어요.')).not.toBeInTheDocument();
        fireEvent.keyDown(screen.getByRole('button', { name: notificationRow }), { key: 'ArrowLeft' });
        fireEvent.click(screen.getByRole('button', { name: 'RESERVE 알림 복원' }));
        fireEvent.click(screen.getByRole('button', { name: '일반 대화 보기' }));
        expect(screen.getByRole('button', { name: notificationRow })).toBeInTheDocument();
        expect(chatService.getSupport).not.toHaveBeenCalled();
    });

    it('filters customer, received, and unread conversations without fetching unrelated pages', async () => {
        useAuthStore.setState({ user: { id: 7, role: 'BUSINESS', name: '사장님' }, isLoggedIn: true });
        useMessengerStore.setState({ sessionIdentity: messengerIdentityOf(useAuthStore.getState()) });
        useMessengerStore.getState().showConversations();
        const mine = page([{ roomId: 31, storeId: 21, type: 'STORE', viewerRole: 'MEMBER', storeName: '내 예약 공방', unread: 0 }]);
        mine.page.totalPages = 2;
        chatService.listConversations.mockResolvedValue(mine);
        chatService.listStoreInbox.mockResolvedValue(page([
            { roomId: 77, storeId: 42, type: 'STORE', viewerRole: 'OWNER', counterpartName: '답변 기다리는 손님', unread: 2 },
            { roomId: 78, storeId: 42, type: 'STORE', viewerRole: 'OWNER', counterpartName: '이미 읽은 손님', unread: 0 },
        ]));
        renderMessenger({ surface: 'panel' });
        const inquiry = { name: /내 예약 공방(?! 대화 메뉴)/ };
        const unread = { name: /답변 기다리는 손님(?! 대화 메뉴)/ };
        const read = { name: /이미 읽은 손님(?! 대화 메뉴)/ };
        await screen.findByRole('button', inquiry);
        await screen.findByRole('button', read);
        const filters = within(screen.getByRole('radiogroup', { name: '대화 목록 필터' }));
        fireEvent.click(filters.getByRole('radio', { name: '내 문의' }));
        expect(screen.getByRole('button', inquiry)).toBeInTheDocument();
        expect(screen.queryByRole('button', unread)).toBeNull();
        fireEvent.click(filters.getByRole('radio', { name: '받은 문의' }));
        expect(screen.getByRole('button', read)).toBeInTheDocument();
        expect(screen.queryByRole('button', inquiry)).toBeNull();
        fireEvent.click(filters.getByRole('radio', { name: '안 읽음' }));
        expect(filters.getByRole('radio', { name: '안 읽음' })).toBeChecked();
        expect(screen.getByRole('button', unread)).toBeInTheDocument();
        expect(screen.queryByRole('button', read)).toBeNull();
        expect(screen.queryByRole('button', { name: '대화 더 보기' })).toBeNull();
        expect(chatService.listConversations).toHaveBeenCalledExactlyOnceWith(0);
    });

    it('labels unread store inquiries by reply state and filters them on the server', async () => {
        useAuthStore.setState({ user: { id: 7, role: 'BUSINESS', name: '사장님' }, isLoggedIn: true });
        useMessengerStore.setState({ sessionIdentity: messengerIdentityOf(useAuthStore.getState()) });
        useMessengerStore.getState().showConversations();
        const rows = [
            { roomId: 77, storeId: 42, type: 'STORE', viewerRole: 'OWNER', counterpartName: 'AI 안내를 받은 손님', unread: 1, replyState: 'AI_ANSWERED' },
            { roomId: 78, storeId: 42, type: 'STORE', viewerRole: 'OWNER', counterpartName: '답변을 기다리는 손님', unread: 1, replyState: 'NEEDS_REPLY' },
        ];
        chatService.listStoreInbox.mockImplementation((_page, _hidden, state) =>
            Promise.resolve(page(state ? rows.filter(row => row.replyState === state) : rows)));
        renderMessenger({ surface: 'panel' });

        const aiLabel = 'AI가 답변한 새 문의 1개';
        const needsReplyLabel = '답변이 필요한 새 문의 1개';
        expect(await screen.findByLabelText(aiLabel)).toHaveClass('is-ai-answered');
        expect(screen.getByLabelText(needsReplyLabel)).not.toHaveClass('is-ai-answered');

        const filters = within(screen.getByRole('radiogroup', { name: '대화 목록 필터' }));
        fireEvent.click(filters.getByRole('radio', { name: 'AI가 답변한 문의' }));
        expect(await screen.findByLabelText(aiLabel)).toBeInTheDocument();
        expect(screen.queryByLabelText(needsReplyLabel)).toBeNull();
        expect(chatService.listStoreInbox).toHaveBeenCalledWith(0, false, 'AI_ANSWERED');

        fireEvent.click(filters.getByRole('radio', { name: '답변이 필요한 문의' }));
        expect(await screen.findByLabelText(needsReplyLabel)).toBeInTheDocument();
        expect(screen.queryByLabelText(aiLabel)).toBeNull();
        expect(chatService.listStoreInbox).toHaveBeenCalledWith(0, false, 'NEEDS_REPLY');
        expect(chatService.listConversations).toHaveBeenCalledExactlyOnceWith(0);
    });

    it('uses the existing server visibility action for a member conversation without opening the room', async () => {
        useMessengerStore.getState().showConversations();
        chatService.listConversations.mockImplementation((pageNumber, hidden) => Promise.resolve(page(hidden ? [] : [
            { roomId: 31, storeId: 21, type: 'STORE', viewerRole: 'MEMBER', storeName: '테스트 공방' },
        ])));
        renderMessenger({ surface: 'panel' });
        fireEvent.keyDown(await screen.findByRole('button', { name: /테스트 공방/ }), { key: 'ArrowLeft' });
        fireEvent.click(screen.getByRole('button', { name: '테스트 공방 숨기기' }));
        await waitFor(() => expect(chatService.setHidden).toHaveBeenCalledExactlyOnceWith(31, 'MEMBER', true));
        expect(chatService.getStore).not.toHaveBeenCalled();
        expect(chatService.getSupport).not.toHaveBeenCalled();
    });

    it('searches through the conversation list without opening rooms and restores the selected result after a blocked conversation', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showHome();
        storeService.getStores.mockResolvedValue(page([
            { id: 31, name: '내 공방', ownerId: 7, status: 'ACTIVE', address: '서울', category: '공방' },
            { id: 42, name: '이웃 공방', ownerId: 8, status: 'ACTIVE', address: '부산', category: '공방' },
        ]));
        chatService.getStore.mockResolvedValue({ roomId: 12, storeId: 42, type: 'STORE', title: '이웃 공방',
            viewerRole: 'MEMBER', canSend: false, blocked: true, blockedByMe: false,
            sendDisabledReason: 'BLOCKED_BY_OTHER', messages: [] });
        const { container } = renderMessenger({ surface: 'panel' });
        expect(screen.queryByRole('button', { name: '가게에 문의' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '대화', exact: true }));
        await user.click(screen.getByRole('button', { name: '채팅 검색' }));
        const input = screen.getByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' });
        expect(storeService.getStores).not.toHaveBeenCalled();
        expect(chatService.getStore).not.toHaveBeenCalled();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        await user.type(input, '공방');
        const own = await screen.findByRole('button', { name: '내 공방, 내 가게에는 문의를 보낼 수 없어요.' });
        expect(own).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(own);
        expect(chatService.getStore).not.toHaveBeenCalled();
        const results = container.querySelector('.reserve-messenger-store-search .reserve-messenger-list-scroll');
        fireEvent.scroll(results, { target: { scrollTop: 88 } });
        const chosen = screen.getByRole('button', { name: '이웃 공방, 문의 시작' });
        fireEvent.click(chosen);
        fireEvent.click(chosen);
        await waitFor(() => expect(chatService.getStore).toHaveBeenCalledExactlyOnceWith(42));
        expect(await screen.findByText('상대방이 차단해 새 메시지를 보낼 수 없어요. 이전 대화는 계속 볼 수 있어요.')).toBeInTheDocument();
        const thread = container.querySelector('.reserve-messenger-thread');
        finishThreadAnimation(thread);
        expect(container.querySelector('.reserve-messenger')).not.toHaveClass('is-opening-thread');
        fireEvent.click(screen.getByRole('button', { name: '검색 결과로 돌아가기' }));
        expect(container.querySelector('.reserve-messenger')).toHaveClass('is-returning-to-list');
        finishThreadAnimation(thread);
        expect(useMessengerStore.getState()).toMatchObject({ activeThread: false, storeSearch: { visible: true } });
        expect(await screen.findByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' })).toHaveValue('공방');
        await waitFor(() => expect(screen.getByRole('button', { name: '이웃 공방, 문의 시작' })).toHaveFocus());
        expect(container.querySelector('.reserve-messenger-store-search .reserve-messenger-list-scroll').scrollTop).toBe(88);
        expect(chatService.sendStore).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: '취소' }));
        expect(await screen.findByRole('button', { name: '채팅 검색' })).toBeInTheDocument();
        expect(useMessengerStore.getState().storeSearch).toBeNull();
    });

    it.each([
        [404, '가게를 찾을 수 없어요.'],
        [409, '현재 문의를 받을 수 없는 가게예요.'],
    ])('keeps a store search recoverable when opening it returns %s', async (status, title) => {
        const user = userEvent.setup();
        useMessengerStore.getState().showConversations();
        storeService.getStores.mockResolvedValue(page([{ id: 42, name: '이웃 공방', ownerId: 8, status: 'ACTIVE' }]));
        chatService.getStore.mockRejectedValue(Object.assign(new Error('store unavailable'), { status }));
        const { container } = renderMessenger({ surface: 'panel' });
        await user.click(screen.getByRole('button', { name: '채팅 검색' }));
        await user.type(screen.getByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' }), '공방');
        fireEvent.click(await screen.findByRole('button', { name: '이웃 공방, 문의 시작' }));
        expect(await screen.findByText(title)).toBeInTheDocument();
        const thread = container.querySelector('.reserve-messenger-thread');
        finishThreadAnimation(thread);
        fireEvent.click(screen.getByRole('button', { name: '검색 결과로 돌아가기' }));
        finishThreadAnimation(thread);
        expect(await screen.findByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' })).toHaveValue('공방');
        await user.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        expect(await screen.findByRole('button', { name: '채팅 검색' })).toBeInTheDocument();
        expect(chatService.sendStore).not.toHaveBeenCalled();
    });

    it('opens a searched message without creating a room or marking unseen messages read', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showConversations();
        chatService.search.mockResolvedValue({ conversations: [], messages: [
            { type: 'MESSAGE', id: 81, messageId: 81, roomId: 12, storeId: 42, kind: 'store', title: '이웃 공방', description: '도자기 문의' },
        ], moreConversations: false, moreMessages: false, page: 0 });
        chatService.getSearchContext.mockResolvedValue({ roomId: 12, storeId: 42, type: 'STORE', title: '이웃 공방',
            viewerRole: 'MEMBER', canSend: true, hasOlderMessages: false,
            messages: [{ id: 81, senderRole: 'OWNER', content: '도자기 문의', createdAt: '2026-10-20T10:00:00' }] });
        const { container } = renderMessenger({ surface: 'panel' });
        await user.click(screen.getByRole('button', { name: '채팅 검색' }));
        await user.type(screen.getByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' }), '도자기');
        fireEvent.click(await screen.findByRole('button', { name: '이웃 공방, 메시지 보기' }));
        await waitFor(() => expect(chatService.getSearchContext).toHaveBeenCalledWith(12, 81));
        expect(await screen.findByText('도자기 문의')).toBeInTheDocument();
        expect(container.querySelector('[data-message-id="81"]')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '최신 대화로 이동' })).toBeInTheDocument();
        expect(chatService.getStore).not.toHaveBeenCalled();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
        expect(chatService.sendStore).not.toHaveBeenCalled();
    });

    it('keeps a failed store search distinct from an empty result and retries it in place', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showHome();
        storeService.getStores.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }))
            .mockResolvedValue(page([]));
        renderMessenger({ surface: 'panel' });
        await user.click(screen.getByRole('button', { name: '대화', exact: true }));
        await user.click(screen.getByRole('button', { name: '채팅 검색' }));
        await user.type(screen.getByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' }), '공방');
        expect(await screen.findByRole('alert')).toHaveTextContent('가게 검색');
        expect(screen.queryByText('검색 결과가 없어요.')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(await screen.findByText('검색 결과가 없어요.')).toBeInTheDocument();
        expect(screen.getByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' })).toHaveValue('공방');
        expect(chatService.getStore).not.toHaveBeenCalled();
    });

    it('opens the hidden list separately and keeps stable room access for reporting', async () => {
        useMessengerStore.setState({ view: 'conversations', activeThread: false });
        chatService.listConversations.mockImplementation((_page, hidden) => Promise.resolve(page(hidden ? [{
            roomId: 12, type: 'STORE', storeId: 42, storeName: '숨긴 가게', counterpartName: '숨긴 가게', viewerRole: 'MEMBER',
        }] : [])));
        chatService.getStore.mockResolvedValue({ roomId: 12, type: 'STORE', storeId: 42, title: '숨긴 가게',
            viewerRole: 'MEMBER', canSend: true, messages: [] });
        renderMessenger();
        fireEvent.click(await screen.findByRole('button', { name: '숨긴 대화 보기' }));
        expect(await screen.findByRole('button', { name: '일반 대화 보기' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('heading', { name: '숨긴 대화' })).toBeInTheDocument();
        fireEvent.click(await screen.findByRole('button', { name: /숨긴 가게(?! 대화 메뉴)/ }));
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalledWith(0, true));
        fireEvent.click(await screen.findByRole('button', { name: '대화 관리' }));
        expect(await screen.findByText('대화 복원')).toBeInTheDocument();
        expect(await screen.findByText('대화 신고')).toBeInTheDocument();
    });

    it.each(['home', 'conversations', 'settings'])('keeps one X on the mobile %s page', async view => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        useMessengerStore.setState({ view, activeThread: false });
        const onClose = vi.fn();
        renderMessenger({ surface: 'page', onClose });
        const close = screen.getByRole('button', { name: '메시지 닫기' });
        expect(screen.getAllByRole('button', { name: '메시지 닫기' })).toHaveLength(1);
        fireEvent.click(close);
        expect(onClose).toHaveBeenCalledOnce();
        expect(useMessengerStore.getState().view).toBe(view);
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalled());
    });

    it('keeps thread back separate from closing the whole mobile messenger', async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        useMessengerStore.getState().showHome();
        const onClose = vi.fn();
        const { container } = renderMessenger({ surface: 'page', onClose });
        fireEvent.click(screen.getByRole('button', { name: '고객지원에 문의' }));
        await screen.findByRole('button', { name: '대화 목록으로 돌아가기' });
        const thread = container.querySelector('.reserve-messenger-thread');
        finishThreadAnimation(thread);
        fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        finishThreadAnimation(thread);
        expect(onClose).not.toHaveBeenCalled();
        expect(useMessengerStore.getState().view).toBe('conversations');
        fireEvent.click(screen.getByRole('button', { name: '메시지 닫기' }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('opens a launcher home without creating, polling or reading a conversation', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showHome();
        renderMessenger();
        expect(await screen.findByRole('heading', { name: '메시지' })).toHaveClass('reserve-messenger-sr-only');
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalled());
        expect(screen.getByText('안녕하세요. 궁금한 점을 남겨주세요.')).toBeInTheDocument();
        expect(screen.queryByText('최근 대화')).not.toBeInTheDocument();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.pollRoom).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: '고객지원에 문의' }));
        await waitFor(() => expect(chatService.getSupport).toHaveBeenCalledTimes(1));
    });

    it('keeps the inquiry home usable and exposes list failures only in conversations', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showHome();
        chatService.listConversations.mockRejectedValue(new Error('offline'));
        renderMessenger();
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalled());
        expect(screen.getByRole('button', { name: '고객지원에 문의' })).toBeEnabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByText('아직 문의한 내역이 없어요.')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '대화', exact: true }));
        expect(await screen.findByRole('alert')).toHaveTextContent('대화 목록을 불러오지 못했어요.');
        expect(screen.queryByRole('button', { name: '고객지원에 문의' })).not.toBeInTheDocument();
        expect(screen.getByLabelText('대화 선택 안내')).toBeInTheDocument();
        expect(chatService.getSupport).not.toHaveBeenCalled();
    });

    it('refreshes only the member list for a regular user without opening or reading a room', async () => {
        const user = userEvent.setup();
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });
        const refresh = await screen.findByRole('button', { name: '대화 목록 새로고침' });
        await waitFor(() => expect(refresh).not.toHaveAttribute('aria-busy', 'true'));
        expect(chatService.listStoreInbox).not.toHaveBeenCalled();
        await user.click(refresh);
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalledTimes(2));
        expect(chatService.listStoreInbox).not.toHaveBeenCalled();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
    });

    it('keeps the last successful conversation list visible when a refresh fails', async () => {
        const user = userEvent.setup();
        const row = {
            roomId: 42,
            storeId: 42,
            type: 'STORE',
            viewerRole: 'MEMBER',
            counterpartName: '새로고침 검증 가게',
            unread: 0,
        };
        const missingRoute = Object.assign(new Error('요청하신 경로를 찾을 수 없어요.'), { status: 404 });
        chatService.listConversations.mockResolvedValueOnce(page([row])).mockRejectedValueOnce(missingRoute);
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });

        expect(await screen.findByRole('button', { name: /새로고침 검증 가게(?! 대화 메뉴)/ })).toBeVisible();
        await user.click(screen.getByRole('button', { name: '대화 목록 새로고침' }));

        expect(await screen.findByText('목록을 새로 불러오지 못했어요. 이전 내용을 보여드려요.'))
            .toBeVisible();
        expect(screen.getByRole('button', { name: /새로고침 검증 가게(?! 대화 메뉴)/ })).toBeVisible();
        expect(screen.getByRole('alert')).toHaveTextContent('목록을 새로 불러오지 못했어요. 이전 내용을 보여드려요.');
    });

    it.each(['BUSINESS', 'ADMIN'])('refreshes both available lists for %s without opening a room', async role => {
        const user = userEvent.setup();
        useAuthStore.setState({ user: { id: 7, role } });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });
        const refresh = await screen.findByRole('button', { name: '대화 목록 새로고침' });
        await waitFor(() => expect(refresh).not.toHaveAttribute('aria-busy', 'true'));
        await user.click(refresh);
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(chatService.listStoreInbox).toHaveBeenCalledTimes(2));
        if (role === 'ADMIN') {
            await waitFor(() => expect(chatService.listAdminSupportInbox).toHaveBeenCalledTimes(2));
        } else {
            expect(chatService.listAdminSupportInbox).not.toHaveBeenCalled();
        }
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
    });

    it('moves the administrator support inbox into the shared messenger', async () => {
        const user = userEvent.setup();
        useAuthStore.setState({
            user: { id: 1, role: 'ADMIN', name: '관리자' },
            isLoggedIn: true,
        });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        chatService.listAdminSupportInbox.mockResolvedValue(page([{
            id: 91,
            memberName: '고객 김',
            memberEmail: 'customer@example.com',
            adminUnread: 2,
            lastMessagePreview: '예약 변경 문의입니다',
            lastMessageAt: '2026-09-17T10:00:00',
        }]));
        chatService.getAdminSupportRoom.mockResolvedValue([{
            id: 11, senderRole: 'MEMBER', content: '예약 변경 문의입니다',
        }]);
        chatService.sendAdminSupportRoom.mockResolvedValue({
            id: 12, senderRole: 'ADMIN', content: '확인했습니다',
        });
        renderMessenger({ surface: 'panel' });

        await user.click(await screen.findByRole('button', { name: '고객 문의 확인' }));
        expect(await screen.findByRole('region', { name: '고객지원 문의' })).toBeInTheDocument();
        const row = await screen.findByRole('button', { name: /고객 김/ });
        expect(row).toHaveTextContent('예약 변경 문의입니다');
        await user.click(row);
        await waitFor(() => expect(chatService.getAdminSupportRoom).toHaveBeenCalledWith(91));
        await user.type(screen.getByRole('textbox', { name: '메시지 입력' }), '확인했습니다');
        await user.click(screen.getByRole('button', { name: '보내기' }));
        await waitFor(() => expect(chatService.sendAdminSupportRoom).toHaveBeenCalledWith(
            91, '확인했습니다', expect.any(String), expect.objectContaining({ signal: expect.any(AbortSignal) }),
        ));
    });

    it('shows a support room once when an administrator also owns that member conversation', async () => {
        useAuthStore.setState({
            user: { id: 1, role: 'ADMIN', name: '관리자' },
            isLoggedIn: true,
        });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        chatService.listAdminSupportInbox.mockResolvedValue(page([{
            id: 91,
            memberName: '한재은',
            memberEmail: 'han@example.com',
            adminUnread: 1,
            lastMessagePreview: '고객 문의입니다',
        }]));
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 91,
            type: 'SUPPORT',
            viewerRole: 'MEMBER',
            counterpartName: 'RESERVE 고객지원',
            unread: 0,
            lastMessagePreview: '고객 문의입니다',
        }]));
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });

        const adminInbox = await screen.findByRole('region', { name: '고객지원 문의' });
        const adminRow = await screen.findByRole('button', { name: /한재은/ });
        expect(within(adminInbox).getAllByRole('button')).toEqual([adminRow]);
        const myConversations = screen.getByRole('region', { name: '내 문의' });
        expect(within(myConversations).queryByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ })).not.toBeInTheDocument();
    });

    it('keeps a real 404 failure visible and permits an explicit retry to recover', async () => {
        const user = userEvent.setup();
        const missingRoute = Object.assign(new Error('요청하신 경로를 찾을 수 없어요.'), { status: 404 });
        chatService.listConversations.mockRejectedValueOnce(missingRoute).mockResolvedValue(page());
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });
        expect(await screen.findByRole('alert')).toHaveTextContent(
            '요청한 대화 목록을 불러올 수 없어요. 잠시 후 다시 시도해주세요.',
        );
        expect(chatService.listConversations).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
        await screen.findByText('아직 문의한 내역이 없어요.');
        expect(chatService.listConversations).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(chatService.getSupport).not.toHaveBeenCalled();
    });

    it('combines a full messenger outage into one neutral retry action', async () => {
        const user = userEvent.setup();
        useAuthStore.setState({
            user: { id: 1, role: 'ADMIN', name: '관리자' },
            isLoggedIn: true,
        });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.setState({ activeThread: false });
        useMessengerStore.getState().showConversations();
        const missingRoute = Object.assign(new Error('요청하신 경로를 찾을 수 없어요.'), { status: 404 });
        chatService.listConversations.mockRejectedValue(missingRoute);
        chatService.listStoreInbox.mockRejectedValue(missingRoute);
        chatService.listAdminSupportInbox.mockRejectedValue(missingRoute);
        renderMessenger({ surface: 'panel' });

        expect(await screen.findByRole('alert')).toHaveTextContent('대화 목록');
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.queryByRole('region', { name: '내 문의' })).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
        await waitFor(() => expect(chatService.listConversations).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(chatService.listStoreInbox).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(chatService.listAdminSupportInbox).toHaveBeenCalledTimes(2));
    });

    it('restores each conversation draft on switching without sending it', async () => {
        const user = userEvent.setup();
        chatService.listConversations.mockResolvedValue(page([42, 43].map(storeId => ({
            roomId: storeId, storeId, type: 'STORE', viewerRole: 'MEMBER', counterpartName: `가게${storeId}`, unread: 0,
        }))));
        chatService.getStore.mockImplementation(storeId => Promise.resolve({
            roomId: storeId, storeId, type: 'STORE', title: `가게${storeId}`, viewerRole: 'MEMBER', canSend: true, messages: [],
        }));
        renderMessenger();
        await user.click(await screen.findByRole('button', { name: /가게42(?! 대화 메뉴)/ }));
        await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());
        await user.type(screen.getByRole('textbox'), '첫 가게 초안');
        await user.click(screen.getByRole('button', { name: /가게43(?! 대화 메뉴)/ }));
        await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());
        expect(screen.getByRole('textbox')).toHaveValue('');
        await user.type(screen.getByRole('textbox'), '둘째 가게 초안');
        await user.click(screen.getByRole('button', { name: /가게42(?! 대화 메뉴)/ }));
        await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('첫 가게 초안'));
        expect(chatService.sendStore).not.toHaveBeenCalled();
    });

    it('keeps one footer in a compact panel and replaces the list with the selected thread', async () => {
        const user = userEvent.setup();
        chatService.listConversations.mockResolvedValue(page([{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', counterpartName: 'RESERVE 고객지원', unread: 0 }]));
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });
        expect(screen.getAllByRole('navigation', { name: '메신저 화면' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: '고객지원에 문의' })).not.toBeInTheDocument();
        await user.click(await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ }));
        await waitFor(() => expect(chatService.getSupport).toHaveBeenCalledTimes(1));
        expect(screen.getAllByRole('navigation', { name: '메신저 화면' })).toHaveLength(1);
        expect(screen.getByRole('button', { name: '홈', exact: true })).toBeDisabled();
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
        finishThreadAnimation(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }).closest('.reserve-messenger-thread'));
        await waitFor(() => expect(screen.queryByLabelText('대화 목록')).not.toBeInTheDocument());
        expect(screen.queryByRole('navigation', { name: '메신저 화면' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        const messenger = screen.getByRole('button', { name: '대화 목록으로 돌아가기' }).closest('.reserve-messenger');
        expect(messenger).toHaveClass('is-returning-to-list', 'has-thread');
        expect(screen.getAllByRole('navigation', { name: '메신저 화면' })).toHaveLength(1);
        finishThreadAnimation(messenger.querySelector('.reserve-messenger-thread'));
        await waitFor(() => expect(screen.getAllByRole('navigation', { name: '메신저 화면' })).toHaveLength(1));
        expect(chatService.getSupport).toHaveBeenCalledTimes(1);
    });

    it.each([390, 960])('keeps an empty conversation list free of duplicate inquiry actions at %ipx', async width => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
        useMessengerStore.getState().showConversations();
        renderMessenger({ surface: 'panel' });
        await screen.findByText('아직 문의한 내역이 없어요.');
        expect(screen.queryByRole('button', { name: '고객지원에 문의' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '홈', exact: true })).toBeEnabled();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
    });

    it('does not repeat draft and keyboard guidance below the compact input', async () => {
        const { container } = renderMessenger();
        await waitFor(() => expect(screen.getByRole('textbox')).toBeEnabled());
        expect(screen.getByPlaceholderText('메시지를 입력하세요')).toHaveAttribute('rows', '1');
        expect(screen.getByRole('textbox')).toHaveAttribute('maxLength', '2000');
        expect(container.querySelector('.reserve-messenger-composer-hint')).toBeNull();
        expect(screen.queryByText(/대화별 초안은 이번 세션/)).not.toBeInTheDocument();
    });

    it('does not replace newer typing when a send fails late', async () => {
        const user = userEvent.setup();
        let failSend;
        chatService.sendSupport.mockImplementationOnce(() => new Promise((_resolve, reject) => { failSend = reject; }));
        renderMessenger();
        await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());
        await user.type(screen.getByRole('textbox'), '보내려던 메시지');
        await user.click(screen.getByRole('button', { name: '보내기' }));
        await user.type(screen.getByRole('textbox'), '새로 입력한 초안');
        failSend(new Error('offline'));
        await waitFor(() => expect(screen.queryByRole('button', { name: '보내는 중' })).not.toBeInTheDocument());
        expect(screen.getByRole('textbox')).toHaveValue('새로 입력한 초안');
    });

    it('links an owner conversation to the public profile and omits canned replies', async () => {
        const user = userEvent.setup();
        useAuthStore.setState({ user: { id: 8, role: 'BUSINESS' }, isLoggedIn: true });
        useMessengerStore.getState().openOwnerRoom(77);
        const publicId = '00000000-0000-4000-8000-000000000007';
        chatService.getStoreInboxRoom.mockResolvedValue({
            roomId: 77, type: 'STORE', storeId: 31, title: '회원7', viewerRole: 'OWNER', canSend: true, messages: [],
            counterpartPublicProfileId: publicId,
        });
        renderMessenger();
        const profileLink = await screen.findByRole('link', { name: '회원7' });
        expect(profileLink).toHaveAttribute('href', '/profile/' + publicId);
        expect(profileLink).toHaveAccessibleDescription('공개 프로필로 이동');
        expect(screen.queryByText('답변 문구')).not.toBeInTheDocument();
        await user.type(screen.getByRole('textbox'), '제가 쓴 문장');
        expect(screen.getByRole('textbox')).toHaveValue('제가 쓴 문장');
        expect(chatService.sendStoreInbox).not.toHaveBeenCalled();
    });

    it('links a guest without a public profile using the authorized conversation', async () => {
        useAuthStore.setState({ user: { id: 8, role: 'BUSINESS' }, isLoggedIn: true });
        useMessengerStore.getState().openOwnerRoom(77);
        chatService.getStoreInboxRoom.mockResolvedValue({
            roomId: 77, type: 'STORE', storeId: 31, title: '예시 손님', viewerRole: 'OWNER', canSend: true, messages: [],
        });
        renderMessenger();
        const profileLink = await screen.findByRole('link', { name: '예시 손님' });
        expect(profileLink).toHaveAttribute('href', '/profile/chat/77');
        expect(profileLink).toHaveClass('reserve-identity-link');
        expect(profileLink).toHaveAccessibleDescription('대화 상대 프로필로 이동');
    });

    it('requires explicit notification opt-in and uses new polling, not initial history', async () => {
        const user = userEvent.setup();
        const notifications = [];
        const NotificationApi = vi.fn(function () {
            this.close = vi.fn();
            notifications.push(this);
        });
        NotificationApi.permission = 'granted';
        NotificationApi.requestPermission = vi.fn();
        vi.stubGlobal('Notification', NotificationApi);
        vi.stubGlobal('isSecureContext', true);
        vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        vi.spyOn(window, 'focus').mockImplementation(() => {});
        useMessengerStore.getState().showHome();
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            messages: [{ id: 1, senderRole: 'ADMIN', content: '이전 비공개 메시지' }],
        });
        const view = renderMessenger();
        expect(NotificationApi).not.toHaveBeenCalled();
        expect(NotificationApi.requestPermission).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'PC 알림 켜기' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '설정' }));
        expect(chatService.getSupport).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'PC 알림 켜기' }));
        await user.click(screen.getByRole('button', { name: '홈' }));
        await user.click(screen.getByRole('button', { name: '고객지원에 문의' }));
        await screen.findByText('이전 비공개 메시지');
        await waitFor(() => expect(chatService.pollRoom).toHaveBeenCalled());
        expect(NotificationApi).not.toHaveBeenCalled();
        chatService.pollRoom.mockResolvedValueOnce([{ id: 2, senderRole: 'ADMIN', content: '새 비공개 메시지' }]);
        fireEvent.focus(window);
        await waitFor(() => expect(NotificationApi).toHaveBeenCalledTimes(1));
        expect(NotificationApi).toHaveBeenCalledWith('RESERVE 새 메시지', {
            body: '새 메시지가 도착했어요. RESERVE에서 확인해주세요.', tag: 'reserve-chat',
        });
        view.unmount();
        expect(notifications[0].close).toHaveBeenCalled();
    });

    it('reads through the received cursor after focus returns and retries a failed acknowledgement', async () => {
        const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        const batch = Array.from({ length: 50 }, (_, index) => ({
            id: index + 1, senderRole: 'ADMIN', content: `수신 ${index + 1}`, createdAt: '2026-09-12T22:00:00',
        }));
        chatService.pollRoom.mockResolvedValueOnce(batch).mockResolvedValue([]);
        chatService.markRead.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
        renderMessenger();
        await screen.findByText('수신 50');
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(1));
        expect(chatService.markRead).not.toHaveBeenCalled();

        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(2));
        expect(chatService.pollRoom).toHaveBeenLastCalledWith(1, 50);
        expect(chatService.markRead).not.toHaveBeenCalled();

        focused.mockReturnValue(true);
        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(3));
        expect(chatService.markRead).toHaveBeenCalledTimes(1);
        expect(chatService.markRead).toHaveBeenLastCalledWith(1, 'MEMBER', 50);

        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(4));
        expect(chatService.markRead).toHaveBeenCalledTimes(2);
        expect(chatService.markRead).toHaveBeenLastCalledWith(1, 'MEMBER', 50);
        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(5));
        expect(chatService.markRead).toHaveBeenCalledTimes(2);
    });

    it('opens a deep-linked store thread and sends with a client message id', async () => {
        const user = userEvent.setup();
        chatService.getStore.mockResolvedValue({
            roomId: 12,
            type: 'STORE',
            storeId: 42,
            title: '모던 필라테스',
            viewerRole: 'MEMBER',
            canSend: true,
            messages: [],
        });
        chatService.sendStore.mockResolvedValue({
            id: 91,
            senderRole: 'MEMBER',
            content: '예약 전에 문의드려요',
            createdAt: '2026-09-12T22:00:00',
        });
        renderMessenger({ initialStoreId: '42' });

        expect(await screen.findByText('모던 필라테스')).toBeInTheDocument();
        await user.type(screen.getByRole('textbox', { name: '메시지 입력' }), '예약 전에 문의드려요');
        await user.click(screen.getByRole('button', { name: '보내기' }));

        await waitFor(() => expect(chatService.sendStore).toHaveBeenCalledWith(
            42,
            '예약 전에 문의드려요',
            expect.any(String),
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        ));
    });

    it('keeps the mobile list first, then opens and closes a conversation', async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 1, type: 'SUPPORT', counterpartName: 'RESERVE 고객지원', viewerRole: 'MEMBER', unread: 0,
        }]));
        const view = renderMessenger();

        expect(chatService.getSupport).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ }));
        const messenger = view.container.querySelector('.reserve-messenger');
        expect(messenger).toHaveClass('has-mobile-thread');

        expect(messenger).toHaveClass('is-opening-thread');
        fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        expect(messenger).not.toHaveClass('is-returning-to-list');
        finishThreadAnimation(messenger.querySelector('.reserve-messenger-thread'));
        await waitFor(() => expect(messenger).not.toHaveClass('is-opening-thread'));
        expect(chatService.getSupport).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        expect(messenger).toHaveClass('is-returning-to-list', 'has-mobile-thread');
        expect(messenger.querySelector('.reserve-messenger-list')).toBeInTheDocument();
        finishThreadAnimation(messenger.querySelector('.reserve-messenger-thread'));
        await waitFor(() => expect(messenger).not.toHaveClass('has-mobile-thread'));
        expect(messenger).not.toHaveClass('is-returning-to-list');
    });

    it('refreshes the list preview from the latest server message after sending', async () => {
        const user = userEvent.setup();
        let latestPreview = '이전 대화';
        chatService.listConversations.mockImplementation(async () => page([{
            roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', counterpartName: '관리자 개인 이름',
            lastMessagePreview: latestPreview, unread: 0,
        }]));
        chatService.sendSupport.mockImplementation(async content => {
            latestPreview = content;
            return { id: 2, senderRole: 'MEMBER', content, createdAt: '2026-09-15T12:00:00' };
        });
        const { container } = renderMessenger();
        const row = await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ });
        expect(row.querySelector('.reserve-messenger-row-preview')).toHaveTextContent('이전 대화');
        expect(container.querySelector('.reserve-messenger-row-subtitle')).toBeNull();
        await user.type(screen.getByRole('textbox', { name: '메시지 입력' }), '새로 보낸 메시지');
        await user.click(screen.getByRole('button', { name: '보내기' }));
        await waitFor(() => expect(row.querySelector('.reserve-messenger-row-preview')).toHaveTextContent('새로 보낸 메시지'));
        expect(row).not.toHaveTextContent('관리자 개인 이름');
    });

    it('separates a business owner inbox from the member conversation list', async () => {
        const user = userEvent.setup();
        useAuthStore.setState({ user: { id: 8, role: 'BUSINESS', name: '사장님' }, isLoggedIn: true });
        useMessengerStore.getState().showConversations();
        chatService.listStoreInbox.mockResolvedValue(page([{
            roomId: 77,
            type: 'STORE',
            storeId: 31,
            storeName: '가게31',
            counterpartName: '회원7',
            viewerRole: 'OWNER',
            unread: 2,
            lastMessagePreview: '예약 가능한가요?',
        }]));
        chatService.getStoreInboxRoom.mockResolvedValue({
            roomId: 77,
            type: 'STORE',
            storeId: 31,
            title: '회원7',
            viewerRole: 'OWNER',
            canSend: true,
            messages: [],
        });
        renderMessenger();

        const row = await screen.findByRole('button', { name: /회원7(?! 대화 메뉴)/ });
        expect(screen.getByText('손님 문의')).toBeInTheDocument();
        await user.click(row);
        await waitFor(() => expect(chatService.getStoreInboxRoom).toHaveBeenCalledWith(77));
    });

    it('loads older messages with a cursor without replacing the recent window', async () => {
        const user = userEvent.setup();
        chatService.getSupport.mockResolvedValue({
            roomId: 1,
            type: 'SUPPORT',
            title: 'RESERVE 고객지원',
            viewerRole: 'MEMBER',
            canSend: true,
            hasOlderMessages: true,
            nextBeforeId: 51,
            messages: [{
                id: 51,
                senderRole: 'MEMBER',
                content: '최근 메시지',
                createdAt: '2026-09-12T22:00:00',
            }],
        });
        chatService.getHistory.mockResolvedValue({
            hasMore: false,
            nextBeforeId: 1,
            messages: [{
                id: 1,
                senderRole: 'ADMIN',
                content: '이전 메시지',
                createdAt: '2026-09-01T09:00:00',
            }],
        });
        renderMessenger();

        await screen.findByText('최근 메시지');
        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));

        await waitFor(() => expect(chatService.getHistory).toHaveBeenCalledWith(1, 51, 50));
        expect(screen.getByText('이전 메시지')).toBeInTheDocument();
        expect(screen.getByText('최근 메시지')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '이전 메시지 보기' })).not.toBeInTheDocument();
    });

    it.each([false, true])('keeps older history reachable after hiding the whole recent window (older hidden: %s)', async hidden => {
        const user = userEvent.setup();
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 51,
            messages: [{ id: 51, senderRole: 'MEMBER', content: '개인 삭제한 최근 메시지', hidden: true,
                createdAt: '2026-09-12T22:00:00' }],
        });
        chatService.getHistory.mockResolvedValue({
            hasMore: false, nextBeforeId: 1,
            messages: [{ id: 1, senderRole: 'ADMIN', content: '이전 대화 내용', hidden,
                createdAt: '2026-09-01T09:00:00' }],
        });
        renderMessenger();

        await user.click(await screen.findByRole('button', { name: '이전 메시지 보기' }));
        await waitFor(() => expect(chatService.getHistory).toHaveBeenCalledWith(1, 51, 50));
        await waitFor(() => expect(screen.queryByRole('button', { name: '이전 메시지 보기' })).not.toBeInTheDocument());
        expect(screen.queryByText('개인 삭제한 최근 메시지')).not.toBeInTheDocument();
        if (hidden) expect(screen.queryByText('이전 대화 내용')).not.toBeInTheDocument();
        else expect(screen.getByText('이전 대화 내용')).toBeInTheDocument();
    });

    it('retries stale history once and keeps its cursor available after another retraction', async () => {
        const user = userEvent.setup();
        let resolveFirst;
        let resolveRetry;
        const firstRequest = new Promise(resolve => { resolveFirst = resolve; });
        const retryRequest = new Promise(resolve => { resolveRetry = resolve; });
        const cancelled = {
            id: 1, senderRole: 'ADMIN', content: '전송이 취소된 메시지예요.',
            retracted: true, retractionRevision: 1, createdAt: '2026-09-01T09:00:00',
        };
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 51,
            messages: [{ id: 51, senderRole: 'MEMBER', content: '최근 메시지', createdAt: '2026-09-12T22:00:00' }],
        });
        chatService.getHistory
            .mockReturnValueOnce(firstRequest)
            .mockReturnValueOnce(retryRequest)
            .mockResolvedValue({ hasMore: false, nextBeforeId: 1, messages: [cancelled] });
        renderMessenger();
        await screen.findByText('최근 메시지');
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(1));
        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));

        chatService.pollRetractions.mockResolvedValue({ messages: [cancelled], nextRevision: 1 });
        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(2));
        await act(async () => resolveFirst({
            hasMore: false, nextBeforeId: 1,
            messages: [{ ...cancelled, content: '폐기할 과거 원문', retracted: false, retractionRevision: null }],
        }));
        expect(chatService.getHistory).toHaveBeenCalledTimes(2);
        expect(chatService.getHistory).toHaveBeenNthCalledWith(2, 1, 51, 50);
        expect(screen.queryByText('폐기할 과거 원문')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '이전 메시지 보기' })).toBeDisabled();

        chatService.pollRetractions.mockResolvedValue({
            messages: [{ ...cancelled, id: 2, retractionRevision: 2 }], nextRevision: 2,
        });
        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(chatService.pollRetractions).toHaveBeenCalledTimes(3));
        await act(async () => resolveRetry({ hasMore: false, nextBeforeId: 1, messages: [cancelled] }));
        expect(chatService.getHistory).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('button', { name: '이전 메시지 보기' })).toBeEnabled();
        expect(screen.queryByText('전송이 취소된 메시지예요.')).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));
        expect(chatService.getHistory).toHaveBeenNthCalledWith(3, 1, 51, 50);
        expect(await screen.findByText('전송이 취소된 메시지예요.')).toBeInTheDocument();
        expect(screen.queryByText('폐기할 과거 원문')).not.toBeInTheDocument();
        expect(screen.getByText('최근 메시지')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '이전 메시지 보기' })).not.toBeInTheDocument();
    });

    it.each(['success', 'failure'])('ignores late history %s after switching rooms without ending the new room request', async (outcome) => {
        const user = userEvent.setup();
        let resolveOld;
        let rejectOld;
        let resolveCurrent;
        const oldRequest = new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
        const currentRequest = new Promise((resolve) => { resolveCurrent = resolve; });
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 51,
            messages: [{ id: 51, senderRole: 'MEMBER', content: 'A 최근 메시지', createdAt: '2026-09-12T22:00:00' }],
        });
        chatService.listConversations.mockResolvedValue(page([
            { roomId: 42, storeId: 42, type: 'STORE', viewerRole: 'MEMBER', counterpartName: '가게42', unread: 0 },
        ]));
        chatService.getStore.mockResolvedValue({
            roomId: 42, storeId: 42, type: 'STORE', title: '가게42', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 151,
            messages: [{ id: 151, senderRole: 'MEMBER', content: 'B 최근 메시지', createdAt: '2026-09-12T23:00:00' }],
        });
        chatService.getHistory.mockReturnValueOnce(oldRequest).mockReturnValueOnce(currentRequest);
        renderMessenger();

        await screen.findByText('A 최근 메시지');
        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));
        expect(chatService.getHistory).toHaveBeenNthCalledWith(1, 1, 51, 50);
        await user.click(await screen.findByRole('button', { name: /가게42(?! 대화 메뉴)/ }));
        await screen.findByText('B 최근 메시지');
        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));
        expect(chatService.getHistory).toHaveBeenNthCalledWith(2, 42, 151, 50);

        await act(async () => {
            if (outcome === 'success') resolveOld({
                hasMore: false, nextBeforeId: 1,
                messages: [{ id: 1, senderRole: 'ADMIN', content: '무시할 A 과거 메시지', createdAt: '2026-09-01T09:00:00' }],
            });
            else rejectOld(new Error('late history failure'));
        });

        expect(screen.queryByText('무시할 A 과거 메시지')).not.toBeInTheDocument();
        expect(screen.queryByText('이전 메시지를 불러오지 못했어요.')).not.toBeInTheDocument();
        expect(screen.getByText('B 최근 메시지')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '이전 메시지 보기' })).toBeDisabled();
        await act(async () => resolveCurrent({
            hasMore: false, nextBeforeId: 101,
            messages: [{ id: 101, senderRole: 'OWNER', content: 'B 과거 메시지', createdAt: '2026-09-02T09:00:00' }],
        }));
        expect(screen.getByText('B 과거 메시지')).toBeInTheDocument();
        expect(screen.getByText('B 최근 메시지')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '이전 메시지 보기' })).not.toBeInTheDocument();
    });

    it.each(['success', 'failure'])('ignores late history %s after settings and returning to the same room', async (outcome) => {
        const user = userEvent.setup();
        let resolveOld;
        let rejectOld;
        const oldRequest = new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            hasOlderMessages: true, nextBeforeId: 51,
            messages: [{ id: 51, senderRole: 'MEMBER', content: 'A 최근 메시지', createdAt: '2026-09-12T22:00:00' }],
        });
        chatService.getHistory.mockReturnValueOnce(oldRequest);
        renderMessenger();

        await screen.findByText('A 최근 메시지');
        await user.click(screen.getByRole('button', { name: '이전 메시지 보기' }));
        expect(chatService.getHistory).toHaveBeenCalledWith(1, 51, 50);
        await user.click(screen.getByRole('button', { name: '설정', exact: true }));
        expect(await screen.findByRole('heading', { name: '설정', exact: true })).toBeInTheDocument();
        expect(screen.queryByText('A 최근 메시지')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '홈', exact: true }));
        await user.click(screen.getByRole('button', { name: /고객지원에 문의/ }));
        await screen.findByText('A 최근 메시지');
        expect(chatService.getSupport).toHaveBeenCalledTimes(2);

        await act(async () => {
            if (outcome === 'success') resolveOld({
                hasMore: false, nextBeforeId: 1,
                messages: [{ id: 1, senderRole: 'ADMIN', content: '무시할 A 과거 메시지', createdAt: '2026-09-01T09:00:00' }],
            });
            else rejectOld(new Error('late history failure'));
        });

        expect(screen.queryByText('무시할 A 과거 메시지')).not.toBeInTheDocument();
        expect(screen.queryByText('이전 메시지를 불러오지 못했어요.')).not.toBeInTheDocument();
        expect(screen.getByText('A 최근 메시지')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '이전 메시지 보기' })).not.toBeDisabled();
    });

    it('shows a blocked store state and lets only the blocker request an unblock', async () => {
        const user = userEvent.setup();
        chatService.getStore.mockResolvedValue({
            roomId: 12,
            type: 'STORE',
            storeId: 42,
            title: '모던 필라테스',
            viewerRole: 'MEMBER',
            canSend: false,
            blocked: true,
            blockedByMe: true,
            sendDisabledReason: 'BLOCKED_BY_ME',
            messages: [],
        });
        renderMessenger({ initialStoreId: '42' });

        expect(await screen.findByText(/내가 차단한 대화/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: '메시지 입력' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '대화 관리' }));
        await user.click(await screen.findByText('내 차단 해제'));

        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: '차단 해제' }));
        await waitFor(() => expect(chatService.setBlocked).toHaveBeenCalledWith(12, 'MEMBER', false));
    });

    it('submits a store conversation report without exposing it as an automatic sanction', async () => {
        const user = userEvent.setup();
        chatService.getStore.mockResolvedValue({
            roomId: 12,
            type: 'STORE',
            storeId: 42,
            title: '모던 필라테스',
            viewerRole: 'MEMBER',
            canSend: true,
            messages: [],
        });
        renderMessenger({ initialStoreId: '42' });

        await screen.findByText('모던 필라테스');
        expect(screen.queryByText('답변 문구')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '가게 보기' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '대화 관리' }));
        await user.click(await screen.findByText('대화 신고'));
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('combobox'));
        await user.click(await screen.findByText('스팸·도배'));
        await user.type(within(dialog).getByPlaceholderText('관리자가 확인할 내용을 적어주세요'), '반복 광고 메시지');
        await user.click(within(dialog).getByRole('button', { name: '신고 접수' }));

        await waitFor(() => expect(chatService.reportConversation).toHaveBeenCalledWith(
            12,
            'MEMBER',
            { reason: 'SPAM', details: '반복 광고 메시지' },
        ));
        await waitFor(() => expect(dialog).toHaveClass('reserve-modal-fade-leave'));
        expect(chatService.setBlocked).not.toHaveBeenCalled();
    });
    it.each([
        [{ kind: 'support' }, 'USER', 'getSupport'],
        [{ kind: 'owner', roomId: 78 }, 'BUSINESS', 'getStoreInboxRoom'],
    ])('opens an explicitly selected existing mobile search conversation: %j', async (initialSelection, role, method) => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        useAuthStore.setState({ user: { id: 7, role }, isLoggedIn: true });
        useMessengerStore.setState({ view: 'home', activeThread: false, sessionIdentity: messengerIdentityOf(useAuthStore.getState()) });
        chatService.getStoreInboxRoom.mockResolvedValue({ roomId: 78, type: 'STORE', title: '받은 문의', viewerRole: 'OWNER', messages: [], canSend: true });
        renderMessenger({ surface: 'page', initialSelection });
        await waitFor(() => expect(chatService[method]).toHaveBeenCalledTimes(1));
        if (method === 'getStoreInboxRoom') expect(chatService[method]).toHaveBeenCalledWith(78);
        expect(chatService.getStore).not.toHaveBeenCalled();
    });

    it('does not open an owner conversation from an unprivileged mobile route hint', () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        useMessengerStore.setState({ view: 'home', activeThread: false });
        renderMessenger({ surface: 'page', initialSelection: { kind: 'owner', roomId: 78 } });
        expect(chatService.getStoreInboxRoom).not.toHaveBeenCalled();
    });

});
