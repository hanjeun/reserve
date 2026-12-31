import React, { Profiler } from 'react';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import dayjs from 'dayjs';
import MessengerContent from './MessengerContent';
import { chatService } from '../../services';
import attachmentService from '../../services/chatService';
import storeService from '../../services/storeService';
import memberService from '../../services/memberService';
import api from '../../api/axios';
import { streamLocalAiTurn } from '../../api/localAiStream';
import useAuthStore from '../../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';
import { getLocalAiConversation } from '../../store/localAiConversation';
import * as aiHistory from '../../utils/localAiHistory';
import * as diskCache from '../../utils/chatAttachmentDiskCache';
import * as imageCache from '../../utils/chatImageCache';

const { profileMessages } = vi.hoisted(() => ({ profileMessages: vi.fn() }));
vi.mock('../../api/localAiStream', () => ({ streamLocalAiTurn: vi.fn() }));
vi.mock('./ChatBubbleList', async importOriginal => {
    const { default: ChatBubbleList } = await importOriginal();
    return { default: props => <Profiler id="말풍선 목록" onRender={profileMessages}><ChatBubbleList {...props} /></Profiler> };
});

vi.mock('../../services/storeService', () => ({ default: { getStores: vi.fn(), getStoreById: vi.fn() } }));
vi.mock('../../services/chatService', async importOriginal => {
    const { default: service } = await importOriginal();
    return { default: { ...service, getImageConfig: vi.fn(), getFile: vi.fn(), checkAttachmentAccess: vi.fn() } };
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
        clearMessages: vi.fn(),
        reportConversation: vi.fn(),
    },
}));

const page = (content = []) => ({
    content,
    page: { number: 0, totalPages: 1, totalElements: content.length },
});

const profileLongChats = process.env.RESERVE_CHAT_PROFILE === 'true';

function captureScreenExit(panel) {
    Object.defineProperty(panel, 'getClientRects', { value: () => [panel.getBoundingClientRect()] });
    let finish;
    panel.animate = vi.fn(() => ({ finished: new Promise(resolve => { finish = resolve; }), cancel: vi.fn() }));
    return () => act(async () => finish());
}

const finishThreadAnimation = thread => {
    const animationName = thread.closest('.reserve-messenger').classList.contains('is-returning-to-list')
        ? 'reserve-messenger-thread-back-out' : 'reserve-messenger-thread-in';
    // AnimationEvent가 없는 jsdom에서 React는 접두사가 붙은 이벤트를 구독할 수 있다.
    for (const type of ['animationend', 'webkitAnimationEnd']) {
        fireEvent(thread, Object.assign(new Event(type, { bubbles: true }), { animationName }));
    }
};

const finishConfirmation = async dialog => {
    await waitFor(() => expect(dialog).toHaveClass('reserve-modal-fade-leave-active'));
    for (const type of ['animationend', 'webkitAnimationEnd']) fireEvent(dialog, new Event(type, { bubbles: true }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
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
        localStorage.removeItem('reserve:local-ai-effort:7');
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
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it.each(['disabled', 'forbidden', 'local', 'allowed'])('uses the server decision for the production AI pilot (%s)', async access => {
        vi.stubEnv('DEV', false);
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', name: '관리자' });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.getState().showHome();
        const status = vi.spyOn(api, 'get');
        if (access === 'disabled' || access === 'forbidden') {
            status.mockRejectedValue({ response: { status: access === 'disabled' ? 404 : 403 } });
        } else {
            status.mockResolvedValue({ available: true, pilot: access === 'allowed', providerName: '검증용 AI', localModel: 'Qwen3.5 4B' });
        }
        renderMessenger({ surface: 'panel' });
        await waitFor(() => expect(status).toHaveBeenCalledWith('/api/ai/status', expect.anything()));
        if (access === 'allowed') {
            fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
            expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toBeInTheDocument();
            expect(screen.queryByText('질문은 검증용 AI에서 처리해요.')).not.toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: '답변 방식, 기본' }));
            expect(await screen.findAllByRole('menuitemradio')).toHaveLength(3);
            expect(screen.queryByText(/Qwen|로컬/)).not.toBeInTheDocument();
        } else {
            expect(screen.queryByRole('button', { name: 'AI 도우미' })).not.toBeInTheDocument();
        }
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it.each([true, false])('limits the Pro preview to a local account with a server balance (dev=%s)', async dev => {
        vi.stubEnv('DEV', dev);
        useAuthStore.getState().login({ id: 703, role: 'BUSINESS', termsAgreed: true });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.getState().showHome();
        const plan = vi.spyOn(memberService, 'getPlan').mockResolvedValue({ business: true, pro: true, storeLimit: 5 });
        const status = vi.spyOn(api, 'get').mockResolvedValue({
            available: true, pilot: false, localAutomation: false,
            credits: { fiveHoursUsed: 0, fiveHoursLimit: 60, weekUsed: 0, weekLimit: 300 },
        });
        renderMessenger({ surface: 'panel' });
        if (dev) {
            fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
            expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toBeEnabled();
            expect(plan).toHaveBeenCalled();
            fireEvent.click(screen.getByRole('button', { name: 'AI 대화 관리' }));
            expect(await screen.findByText('대화 내용 삭제')).toBeInTheDocument();
            expect(screen.queryByText('답장할 대화 선택')).not.toBeInTheDocument();
        } else {
            expect(screen.queryByRole('button', { name: 'AI 도우미' })).not.toBeInTheDocument();
            expect(status).not.toHaveBeenCalledWith('/api/ai/status', expect.anything());
        }
    });

    it('clears just the open AI history and leaves the room only after confirming again', async () => {
        vi.stubEnv('DEV', true);
        useAuthStore.getState().login({ id: 747, role: 'ADMIN', termsAgreed: true });
        useMessengerStore.getState().showHome();
        vi.spyOn(api, 'get').mockResolvedValue({ available: true, pilot: false, providerName: '테스트' });
        streamLocalAiTurn.mockResolvedValueOnce({ message: '테스트 안내입니다.' });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        fireEvent.change(input, { target: { value: '테스트 질문' } });
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        await screen.findByText('테스트 안내입니다.');
        const manage = async (action, submit) => {
            const trigger = screen.getByRole('button', { name: 'AI 대화 관리' });
            fireEvent.pointerDown(trigger);
            fireEvent.click(trigger);
            const first = (await screen.findByText('답장할 대화 선택')).closest('[role="menuitem"]');
            expect(first).not.toHaveClass('ant-dropdown-menu-item-active');
            expect(first).not.toHaveFocus();
            if (submit === '나가기') {
                const emptyClear = screen.getByText('대화 내용 삭제').closest('[role="menuitem"]');
                expect(emptyClear).toHaveAttribute('aria-disabled', 'true');
                fireEvent.click(emptyClear);
                expect(screen.queryByRole('dialog')).toBeNull();
            }
            fireEvent.click(screen.getByText(action));
            const dialog = await screen.findByRole('dialog');
            expect(dialog).toHaveTextContent('이 브라우저에서');
            fireEvent.click(within(dialog).getByRole('button', { name: submit }));
            await finishConfirmation(dialog);
        };
        await manage('채팅방 나가기', '취소');
        expect(screen.getByText('테스트 안내입니다.')).toBeVisible();
        await manage('대화 내용 삭제', '삭제');
        expect(screen.queryByText('테스트 안내입니다.')).toBeNull();
        expect(input).toBeEnabled();
        await manage('채팅방 나가기', '나가기');
        await waitFor(() => expect(input).not.toBeInTheDocument());
        expect(chatService.leave).not.toHaveBeenCalled();
        expect(chatService.clearMessages).not.toHaveBeenCalled();
    });

    it('removes only the chosen stored AI thread from the list and keeps the other row', async () => {
        const user = userEvent.setup();
        useAuthStore.getState().login({ id: 749, role: 'ADMIN', termsAgreed: true });
        useMessengerStore.getState().showConversations();
        vi.spyOn(api, 'get').mockResolvedValue({ available: true, pilot: true });
        const sibling = { threadId: 'another', question: '다른 방의 질문', createdAt: 20 };
        const selected = { threadId: 'chosen', question: '나갈 방의 질문', createdAt: 40 };
        const read = vi.spyOn(aiHistory, 'readAiThreads').mockResolvedValue([selected, sibling]);
        const remove = vi.spyOn(aiHistory, 'deleteAiHistory').mockImplementation(async () => {
            read.mockResolvedValue([sibling]);
        });
        renderMessenger({ surface: 'panel' });
        const target = await screen.findByRole('button', { name: /나갈 방의 질문/ });
        target.focus();
        await user.keyboard('{ArrowRight}{Tab}{Enter}');
        const dialog = await screen.findByRole('dialog', { name: '채팅방에서 나갈까요?' });
        expect(remove).not.toHaveBeenCalled();
        fireEvent.click(within(dialog).getByRole('button', { name: '나가기' }));
        await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith([749, 'chosen'], undefined));
        await waitFor(() => expect(screen.queryByText('나갈 방의 질문')).toBeNull());
        expect(screen.getByText('다른 방의 질문')).toBeVisible();
        expect(chatService.leave).not.toHaveBeenCalled();
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it('opens saved AI rooms from read-only home and reacts to another tab clearing a question', async () => {
        vi.stubEnv('DEV', true);
        useAuthStore.getState().login({ id: 745, role: 'ADMIN', termsAgreed: true });
        useMessengerStore.getState().showHome();
        let channel;
        vi.stubGlobal('BroadcastChannel', class {
            constructor(name) { if (name === 'reserve-local-ai-list:745') channel = this; }
            close() {}
        });
        vi.spyOn(api, 'get').mockResolvedValue({ available: false, pilot: true });
        const hasHistory = vi.spyOn(aiHistory, 'hasAiHistory').mockResolvedValue(true);
        const entry = { threadId: 'selected', createdAt: 100 };
        const read = vi.spyOn(aiHistory, 'readAiThreads').mockResolvedValue([{ ...entry, question: '저장된 질문' }]);
        renderMessenger({ surface: 'panel' });
        await waitFor(() => expect(hasHistory).toHaveBeenCalledWith(745));
        await act(async () => {});
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const row = await screen.findByRole('button', { name: /저장된 질문/ });
        expect(row).toHaveAttribute('data-ai-thread', 'selected');
        const remove = vi.spyOn(aiHistory, 'deleteAiHistory').mockResolvedValue(undefined);
        fireEvent.keyDown(row, { key: 'ArrowLeft' });
        fireEvent.click(screen.getByRole('button', { name: /AI 도우미 1 내용 삭제/ }));
        const dialog = await screen.findByRole('dialog');
        read.mockResolvedValue([entry]);
        act(() => channel.onmessage({ data: 'cleared' }));
        await screen.findByText('대화 내용이 없어요.');
        await finishConfirmation(dialog);
        fireEvent.keyDown(row, { key: 'ArrowLeft' });
        expect(row.closest('.reserve-messenger-row-actions')).not.toHaveAttribute('data-reveal');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(remove).not.toHaveBeenCalled();
        expect(screen.queryByText('저장된 질문')).toBeNull();
        read.mockResolvedValue([{ ...entry, createdAt: 200, question: '새로운 질문' }]);
        act(() => channel.onmessage({ data: 'cleared' }));
        fireEvent.keyDown(await screen.findByRole('button', { name: /새로운 질문/ }), { key: 'ArrowLeft' });
        expect(screen.getByRole('button', { name: /AI 도우미 1 내용 삭제/ })).toBeEnabled();
        read.mockResolvedValue([]);
        act(() => channel.onmessage({ data: 'cleared' }));
        await screen.findByText('이 기기에 저장된 AI 대화가 없어요.');
        expect(screen.getByRole('button', { name: '메시지 홈으로 돌아가기' })).toBeVisible();
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it('keeps the local admin assistant accessible for history with the AI server switched off', async () => {
        vi.stubEnv('DEV', true);
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', name: '관리자' });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.getState().showHome();
        vi.spyOn(api, 'get').mockRejectedValue({ response: { status: 404 } });
        renderMessenger({ surface: 'panel' });

        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        expect(await screen.findByRole('textbox', { name: 'AI 도우미에게 질문' })).toBeDisabled();
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it.each(['available', 'forbidden', 'member'])('gates AI settings and its processor disclosure (%s)', async access => {
        useAuthStore.setState({ user: { id: 7, role: access === 'member' ? 'USER' : 'ADMIN' } });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.setState({ view: 'settings' });
        const get = vi.spyOn(api, 'get');
        if (access === 'forbidden') get.mockRejectedValue({ response: { status: 403 } });
        else get.mockResolvedValue({ available: true, providerName: '로컬 검증 업체' });
        renderMessenger({ surface: 'panel' });
        expect(screen.getByRole('heading', { name: '설정' })).toBeInTheDocument();
        if (access === 'available') {
            expect(await screen.findByRole('combobox', { name: '대화 기억 범위' })).toHaveAccessibleDescription(/로컬 검증 업체로 보내요/);
            const historyButton = screen.getByRole('button', { name: 'AI 대화 기록 보기' });
            historyButton.closest('.reserve-messenger-settings-scroll').scrollTop = 632;
            fireEvent.click(historyButton);
            fireEvent.click(await screen.findByRole('button', { name: '메시지 설정으로 돌아가기' }));
            const restored = await screen.findByRole('button', { name: 'AI 대화 기록 보기' });
            expect(restored).toHaveFocus();
            expect(restored.closest('.reserve-messenger-settings-scroll').scrollTop).toBe(632);
        } else {
            if (access === 'forbidden') await waitFor(() => expect(get).toHaveBeenCalledWith('/api/ai/status', expect.anything()));
            else expect(get).not.toHaveBeenCalledWith('/api/ai/status', expect.anything());
            expect(screen.queryByRole('combobox', { name: '대화 기억 범위' })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'AI 대화 기록 보기' })).not.toBeInTheDocument();
            expect(screen.queryByText(/로컬 검증 업체/)).not.toBeInTheDocument();
        }
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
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

    it('opens the AI composer immediately and restores the messenger footer when going back', async () => {
        useAuthStore.setState({ user: { id: 7, role: 'ADMIN' } });
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
        useMessengerStore.setState({ view: 'home' });
        const read = api.get.bind(api);
        vi.spyOn(api, 'get').mockImplementation((url, options) => url === '/api/ai/status'
            ? Promise.resolve({ available: true, localModel: 'Qwen3.5 4B', pilot: false }) : read(url, options));
        let finish;
        const send = streamLocalAiTurn.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        vi.spyOn(aiHistory, 'readAiHistory').mockResolvedValueOnce({ turns: [], hasOlder: false });
        renderMessenger({ surface: 'panel' });

        expect(screen.getByRole('navigation', { name: '메신저 화면' })).toBeInTheDocument();
        const aiButton = await screen.findByRole('button', { name: 'AI 도우미' });
        const home = aiButton.closest('.reserve-messenger-home');
        const finishHomeExit = captureScreenExit(home);
        fireEvent.click(aiButton);
        expect(home).toHaveAttribute('inert');
        expect(home.animate.mock.calls[0][0][1].transform).toBe('translateX(-12px)');
        await finishHomeExit();
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        expect(screen.queryByRole('navigation', { name: '메신저 화면' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'OpenAI 사용 시작' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: '가게 목록에서 검색' })).not.toBeInTheDocument();
        expect(input).toHaveAttribute('placeholder', 'AI에 물어보기');
        const welcome = await screen.findByRole('group', { name: '추천 질문' });
        expect(screen.getByText('무엇을 도와드릴까요?')).toBeInTheDocument();
        expect(screen.getByRole('log', { name: 'AI 도우미 대화' })).toBeEmptyDOMElement();
        expect(welcome.closest('.reserve-messenger-ai-welcome').querySelector('.reserve-messenger-ai-avatar')).toBeNull();
        expect(welcome.closest('.reserve-messenger-ai-welcome').querySelector('.reserve-ai-welcome-mark linearGradient')).not.toBeNull();
        expect(within(welcome).getAllByRole('button')).toHaveLength(2);
        expect(screen.queryByText(/Qwen/)).not.toBeInTheDocument();
        const picker = screen.getByRole('button', { name: '답변 방식, 기본' });
        fireEvent.click(picker);
        fireEvent.click(await screen.findByRole('menuitemradio', { name: '로컬 · Qwen3.5 4B' }));
        expect(picker).toHaveTextContent('로컬');
        expect(input).toHaveValue('');
        fireEvent.click(within(welcome).getByRole('button', { name: '얼음이 뜨는 이유' }));
        expect(input).toHaveValue('얼음이 물에 뜨는 이유를 한 문장으로 설명해 줘.');
        expect(send).not.toHaveBeenCalled();
        fireEvent.click(picker);
        fireEvent.click(await screen.findByRole('menuitemradio', { name: '기본' }));
        expect(input).toHaveValue('얼음이 물에 뜨는 이유를 한 문장으로 설명해 줘.');
        expect(within(welcome).getAllByRole('button')).toHaveLength(2);
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.click(within(welcome).getByRole('button', { name: '예약금 없는 가게' }));
        expect(input).toHaveValue('예약금 없는 가게 알려줘');
        expect(input).toHaveFocus();
        expect(within(welcome).getByRole('button', { name: '내 예약 확인' })).toBeDisabled();
        expect(send).not.toHaveBeenCalled();
        const effort = screen.getByRole('button', { name: '답변 방식, 기본' });
        fireEvent.keyDown(effort, { key: 'ArrowDown' });
        expect(effort).toHaveAttribute('aria-expanded', 'true');
        fireEvent.keyDown(effort, { key: 'Escape' });
        expect(effort).toHaveAttribute('aria-expanded', 'false');
        expect(effort).toHaveFocus();
        fireEvent.click(effort);
        expect(await screen.findByRole('menuitemradio', { name: '기본' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('menuitemradio', { name: '간단히' })).toBeEnabled();
        fireEvent.click(screen.getByRole('menuitemradio', { name: '깊게 생각하기' }));
        expect(effort).toHaveAccessibleName('답변 방식, 깊게 생각하기');
        expect(effort).toHaveTextContent('깊게');
        expect(send).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { value: '성수 카페 찾아줘' } });
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        expect(welcome).not.toBeInTheDocument();
        const status = screen.getByRole('status', { name: '어떤 가게를 찾으시는지 살펴보고 있어요' });
        expect(effort).toBeDisabled();
        expect(status).toHaveTextContent('어떤 가게를 찾으시는지 살펴보고 있어요');
        expect(status).not.toHaveClass('reserve-chat-message-bubble');
        expect(status.querySelector('.reserve-messenger-ai-sparkle')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByRole('button', { name: '답변 중지' })).toBeEnabled();
        expect(screen.getByText('성수 카페 찾아줘')).toHaveAttribute('data-sent');
        fireEvent.change(input, { target: { value: '다음 질문' } });
        await waitFor(() => expect(send).toHaveBeenCalledOnce());
        act(() => send.mock.calls[0][1].onPhase('search_stores'));
        expect(screen.getByRole('status', { name: '가게를 찾고 있어요' })).toBeInTheDocument();
        await act(async () => finish({ message: '성수에서 찾으시는 카페를 살펴봤어요.', stores: [{
            publicId: '663c0bf6-e4f5-4323-8568-fa3712d67ac6', name: '성수 카페', address: '서울 성동구',
        }] }));
        expect(status).toHaveAttribute('role', 'group');
        expect(screen.getByRole('link', { name: /성수 카페/ })).toBeInTheDocument();
        expect(screen.getByText('성수에서 찾으시는 카페를 살펴봤어요.')).toHaveClass('reserve-chat-text-bubble');
        expect(screen.getByText('성수에서 찾으시는 카페를 살펴봤어요.')).not.toHaveClass('is-received');
        expect(input).toHaveValue('다음 질문');
        expect(send).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ question: '성수 카페 찾아줘', reasoningEffort: 'high', shareWithAi: true }), expect.anything());

        const back = screen.getByRole('button', { name: '메시지 홈으로 돌아가기' });
        const assistant = back.closest('.reserve-messenger-ai');
        const finishAiExit = captureScreenExit(assistant);
        fireEvent.click(back);
        expect(assistant).toHaveAttribute('inert');
        expect(assistant.animate.mock.calls[0][0][1].transform).toBe('translateX(12px)');
        await finishAiExit();
        expect(screen.getByRole('navigation', { name: '메신저 화면' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'AI 도우미' })).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'AI 도우미' }));
        expect(screen.queryByText('성수 카페 찾아줘')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toHaveValue('');
        expect(await screen.findByRole('group', { name: '추천 질문' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '메시지 홈으로 돌아가기' }));
        fireEvent.click(await screen.findByRole('button', { name: '대화', exact: true }));
        fireEvent.click(await screen.findByRole('radio', { name: 'AI' }));
        const thread = await screen.findByRole('button', { name: /성수 카페 찾아줘/ });
        expect(thread.querySelector('.reserve-messenger-ai-avatar .reserve-messenger-ai-sparkle')).toHaveAttribute('aria-hidden', 'true');
        expect(thread.querySelectorAll('.reserve-messenger-ai-avatar svg.reserve-ai-mark linearGradient stop')).toHaveLength(3);
        fireEvent.click(thread);
        expect(await screen.findByText('성수에서 찾으시는 카페를 살펴봤어요.')).toBeInTheDocument();
        expect(screen.getByText('성수 카페 찾아줘')).not.toHaveAttribute('data-sent');
        expect(screen.queryByRole('group', { name: '추천 질문' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '답변 방식, 깊게 생각하기' })).toBeEnabled();
        expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toHaveValue('다음 질문');
        expect(send).toHaveBeenCalledTimes(1);
    });

    it.each([
        [{ status: 429 }, '사용 한도에 도달했어요. 잠시 후 다시 시도해주세요.'],
        [{ status: 429, data: { code: 'LOCAL_MINUTE' }, message: 'RESERVE에서는 최근 1분에 질문을 2개까지 보낼 수 있어요.' },
            'RESERVE에서는 최근 1분에 질문을 2개까지 보낼 수 있어요.'],
        [{ status: 503, data: { code: 'PROVIDER_CREDITS' }, message: 'AI 공급사의 API 크레딧이 소진됐어요.' },
            'AI 공급사의 API 크레딧이 소진됐어요.'],
    ])('shows only the matching text for a denied AI request (%j)', async (failure, expectedText) => {
        useAuthStore.getState().login({ id: 74, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        streamLocalAiTurn.mockRejectedValueOnce(failure);
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));

        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        fireEvent.change(input, { target: { value: '성수 카페 찾아줘' } });
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));

        const notice = await screen.findByText(expectedText);
        const reply = notice.parentElement;
        expect(reply.textContent).toBe(expectedText);
        expect(within(reply).queryByRole('link')).not.toBeInTheDocument();
        expect(input).toHaveValue('성수 카페 찾아줘');
    });

    it('같은 채팅에서 로컬을 선택하면 직접 보낸 다음 질문부터 직전 문답을 이어가요', async () => {
        useAuthStore.getState().login({ id: 73, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true, pilot: false, providerName: 'OpenAI', localModel: 'Qwen3.5 4B' });
        const send = streamLocalAiTurn.mockResolvedValueOnce({ message: '물보다 밀도가 낮아서 떠요.' })
            .mockResolvedValueOnce({ message: '같은 크기라면 얼음이 가벼워요.', localExplanation: true, privateData: true });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        const ask = text => {
            fireEvent.change(input, { target: { value: text } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        ask('얼음은 왜 떠요?');
        expect(await screen.findByText('물보다 밀도가 낮아서 떠요.')).toBeInTheDocument();
        expect(send.mock.calls[0][0]).not.toHaveProperty('localOnly');
        fireEvent.click(screen.getByRole('button', { name: '답변 방식, 기본' }));
        fireEvent.click(await screen.findByRole('menuitemradio', { name: '로컬 · Qwen3.5 4B' }));
        expect(send).toHaveBeenCalledOnce();
        expect(input).toHaveValue('');
        ask('더 쉽게 설명해줘');
        expect(await screen.findByText('같은 크기라면 얼음이 가벼워요.')).toBeInTheDocument();
        expect(send.mock.calls[1][0]).toMatchObject({ localOnly: true, question: '더 쉽게 설명해줘',
            previous: { question: '얼음은 왜 떠요?', answer: '물보다 밀도가 낮아서 떠요.' } });
        expect(screen.getByText('얼음은 왜 떠요?')).toBeInTheDocument();
    });

    it('shows addresses for same-name reservation results and lets the next question name the intended place', async () => {
        useAuthStore.getState().login({ id: 75, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        const first = { publicId: 'bee54d84-ba91-4804-ae58-2299d2ae1916', name: 'reserve', address: '서울 양천구' };
        const second = { publicId: '962cf3f5-d89b-4b7a-ae63-56e075dc51d4', name: 'RESERVE', address: '경기 안산시' };
        const send = streamLocalAiTurn.mockResolvedValueOnce({ message: '어느 가게인지 이름이나 주소로 골라주세요.',
            needsCondition: true, searchContext: { keyword: 'reserve' }, stores: [first, second] })
            .mockResolvedValueOnce({ message: '선택한 가게의 내일 시간을 확인했어요.' });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        const ask = question => {
            fireEvent.change(input, { target: { value: question } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        ask('reserve는?');
        expect(await screen.findByRole('link', { name: /RESERVE\s*경기 안산시/ })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /reserve\s*서울 양천구/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /선택됨|경기 안산시 선택/ })).not.toBeInTheDocument();
        ask('경기 안산시 RESERVE 내일 2명');
        await screen.findByText('선택한 가게의 내일 시간을 확인했어요.');
        expect(send.mock.calls[1][0]).toMatchObject({ question: '경기 안산시 RESERVE 내일 2명',
            previous: { answer: expect.stringContaining(second.publicId) }, searchContext: { keyword: 'reserve' } });
    });

    it('shows an AI history skeleton only until the first read and keeps the composer available', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        let finishRead;
        const history = [{ id: 'saved-turn', createdAt: 2, question: '이전 질문', answer: { message: '저장한 답변' } }];
        vi.spyOn(aiHistory, 'readAiHistory').mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
            .mockImplementation(() => new Promise(() => {}));
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        expect(screen.getByRole('status', { name: 'AI 대화 불러오는 중' })).toBeInTheDocument();
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        fireEvent.change(input, { target: { value: '작성 중' } });
        await act(async () => finishRead({ turns: history, hasOlder: false }));
        expect(screen.getByText('저장한 답변')).toBeInTheDocument();
        expect(screen.queryByRole('status', { name: 'AI 대화 불러오는 중' })).not.toBeInTheDocument();
        expect(input).toHaveValue('작성 중');
        fireEvent.click(screen.getByRole('button', { name: '메시지 홈으로 돌아가기' }));
        fireEvent.click(await screen.findByRole('button', { name: '대화', exact: true }));
        fireEvent.click(await screen.findByRole('button', { name: /이전 질문/ }));
        expect(screen.getByText('저장한 답변').closest('[data-arrived]')).toBeNull();
        expect(screen.queryByRole('status', { name: 'AI 대화 불러오는 중' })).not.toBeInTheDocument();
    });

    it('stops the AI request immediately, keeps the next draft and discards the late response', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        let finishFirst;
        const stopRequest = vi.spyOn(api, 'post').mockResolvedValue(null);
        const post = streamLocalAiTurn.mockImplementation(body => {
            if (body.question === '첫 번째 질문') return new Promise(resolve => { finishFirst = resolve; });
            return Promise.resolve({ message: '두 번째 답변' });
        });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        fireEvent.change(input, { target: { value: '첫 번째 질문' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
        const [{ requestId, reasoningEffort }, { signal }] = post.mock.calls[0];
        expect(reasoningEffort).toBe('medium');
        const stop = screen.getByRole('button', { name: '답변 중지' });
        expect(stop).toBeEnabled();
        expect(stop.querySelector('.reserve-chat-stop-glyph')).toBeInTheDocument();
        expect(stop.querySelector('.reserve-arc-spinner')).toBeNull();
        fireEvent.change(input, { target: { value: '두 번째 질문' } });
        fireEvent.click(stop);
        expect(signal.aborted).toBe(true);
        expect(stopRequest).toHaveBeenCalledExactlyOnceWith(`/api/ai/turns/${requestId}/stop`, {});
        expect(screen.getByText('답변을 중지했어요.')).toBeInTheDocument();
        expect(input).toHaveValue('두 번째 질문');
        expect(input).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        await act(async () => finishFirst({ message: '늦은 첫 번째 답변' }));
        expect(await screen.findByText('두 번째 답변')).toBeInTheDocument();
        expect(screen.queryByText('늦은 첫 번째 답변')).not.toBeInTheDocument();
        const second = post.mock.calls.find(([body]) => body.question === '두 번째 질문')[0];
        expect(second.requestId).not.toBe(requestId);
        expect(second.previous).toBeUndefined();
    });

    it('continues the same AI answer with a new request ID and preserves a draft', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        const stop = vi.spyOn(api, 'post').mockResolvedValue(null);
        let finish;
        const send = streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
            .mockResolvedValueOnce({ message: ' 이후의 글' });
        const conversation = getLocalAiConversation(7);
        conversation.setDraft('빠른 질문');
        const pending = conversation.ask();
        await waitFor(() => expect(send).toHaveBeenCalledOnce());
        const [{ requestId }, events] = send.mock.calls[0];
        events.onDelta('받은 ');
        events.onDelta('부분');
        await conversation.cancel();
        events.onDelta('늦은 부분');
        finish({ message: '늦은 완료' });
        await pending;
        const [stopped] = conversation.state.getState().turns;
        expect(stopped).toMatchObject({ question: '빠른 질문', stopped: true, partialText: '받은 부분' });
        expect(stopped.answer).toBeUndefined();
        conversation.setDraft('새 초안');
        await conversation.restart();
        expect(send).toHaveBeenCalledOnce();
        conversation.setDraft('');
        await conversation.restart();
        expect(send.mock.calls[1][0].requestId).not.toBe(requestId);
        expect(send.mock.calls[1][0].question).toBe('빠른 질문');
        expect(send.mock.calls[1][0].resumeText).toBe('받은 부분');
        expect(send.mock.calls[1][0].previous).toBeUndefined();
        expect(conversation.state.getState().turns).toEqual([expect.objectContaining({
            id: requestId, createdAt: stopped.createdAt, question: '빠른 질문', answer: { message: '받은 부분 이후의 글', searchContext: null },
        })]);
        expect(conversation.state.getState().turns[0].stopped).toBeUndefined();
        expect(stop).toHaveBeenCalledOnce();
    });

    it('restores an AI stop made before the first history read without sending the question', async () => {
        const member = { id: 7, role: 'ADMIN' };
        useAuthStore.getState().login(member);
        const records = new Map();
        let finishRead;
        vi.spyOn(aiHistory, 'readAiHistory').mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
            .mockImplementation(async () => ({ turns: [...records.values()], hasOlder: false }));
        vi.spyOn(aiHistory, 'writeAiTurn').mockImplementation(async (_memberId, turn, create) => {
            if (!create && !records.has(turn.id)) return false;
            records.set(turn.id, turn);
            return true;
        });
        const post = vi.spyOn(api, 'post').mockResolvedValue(null);
        const conversation = getLocalAiConversation(7);
        conversation.open();
        conversation.setDraft('중지할 첫 질문');
        const sending = conversation.ask();
        const canceling = conversation.cancel();
        expect(conversation.state.getState().pendingId).toBeNull();
        finishRead({ turns: [], hasOlder: false });
        await Promise.all([sending, canceling]);
        expect([...records.values()]).toEqual([expect.objectContaining({ question: '중지할 첫 질문', stopped: true })]);
        useAuthStore.getState().login({ id: 8, role: 'ADMIN' });
        useAuthStore.getState().login(member);
        const restored = getLocalAiConversation(7);
        restored.open();
        await waitFor(() => expect(restored.state.getState().historyLoading).toBe(false));
        expect(restored.state.getState().turns[0]).toMatchObject({ question: '중지할 첫 질문', stopped: true });
        expect(restored.state.getState().pendingId).toBeNull();
        expect(post).not.toHaveBeenCalled();
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
    });

    it.each(['available', 'unavailable'])('honors another tab clearing an AI request when history storage is %s', async availability => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN' });
        let channel;
        vi.stubGlobal('BroadcastChannel', class {
            constructor() { channel = this; }
            postMessage() {}
            close() {}
        });
        const records = new Map();
        const read = vi.spyOn(aiHistory, 'readAiHistory').mockImplementation(async () => ({ turns: [...records.values()], hasOlder: false }));
        vi.spyOn(aiHistory, 'writeAiTurn').mockImplementation(async (_memberId, turn, create) => {
            if (!create && !records.has(turn.id)) return false;
            records.set(turn.id, turn);
            return true;
        });
        let finish;
        const stop = vi.spyOn(api, 'post').mockResolvedValue(null);
        const post = streamLocalAiTurn.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const conversation = getLocalAiConversation(7);
        conversation.open();
        conversation.setDraft('다른 탭에서 삭제할 질문');
        const sending = conversation.ask();
        await waitFor(() => expect(post).toHaveBeenCalledOnce());
        const [{ requestId }, { signal }] = post.mock.calls[0];
        conversation.setDraft('현재 탭의 새 초안');
        records.clear();
        if (availability === 'unavailable') read.mockRejectedValueOnce(new Error('storage unavailable'));
        channel.onmessage({ data: 'cleared' });
        await waitFor(() => expect(signal.aborted).toBe(true));
        finish({ message: '지운 대화의 답변' });
        await sending;
        expect(post).toHaveBeenCalledOnce();
        expect(stop).toHaveBeenCalledExactlyOnceWith(`/api/ai/turns/${requestId}/stop`, {});
        expect(records.size).toBe(0);
        expect(conversation.state.getState()).toMatchObject({ turns: [], pendingId: null, draft: '현재 탭의 새 초안' });
    });

    it('forwards only a public store UUID and one public help title, and remembers an explicit effort for that member', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        const post = streamLocalAiTurn.mockResolvedValueOnce({ message: '이용 안내를 찾았어요.', sources: [
            { title: '예약 안내', path: '/guide/user' },
        ] }).mockResolvedValueOnce({ message: '선택 가능한 시간이에요.' });
        const conversation = getLocalAiConversation(7);
        const publicId = 'bcd5c1ab-061b-48e2-8fee-7ed2cb799d1f';
        conversation.setEffort('high');
        conversation.setDraft('예약 방법');
        await conversation.ask(publicId.toUpperCase());
        expect(post.mock.calls[0][0]).toMatchObject({ currentStorePublicId: publicId, reasoningEffort: 'high' });
        expect(conversation.state.getState().turns[0].answer.sources).toEqual([{ title: '예약 안내', path: '/guide/user' }]);
        conversation.setDraft('조금 더 알려줘');
        await conversation.ask('/store/private?view=account');
        const followUp = post.mock.calls[1][0];
        expect(followUp).not.toHaveProperty('currentStorePublicId');
        expect(followUp.previous).toEqual({ question: '예약 방법', answer: '이용 안내를 찾았어요.\n예약 안내' });
        useAuthStore.getState().login({ id: 8, role: 'ADMIN' });
        expect(getLocalAiConversation(8).state.getState().effort).toBe('medium');
        useAuthStore.getState().login({ id: 7, role: 'ADMIN' });
        expect(getLocalAiConversation(7).state.getState().effort).toBe('high');
    });

    it('keeps the selected café and its evening window in chat for a party-size follow-up', async () => {
        useAuthStore.getState().login({ id: 73, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        const first = { publicId: '1ed68f5c-0988-42c6-a09a-a15429d6b540', name: '모의 솔카페' };
        const second = { publicId: 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5', name: '모의 숲카페' };
        const conditions = { keyword: '카페', region: '성수', date: '2026-11-26', guests: 2, fromTime: '18:00', untilTime: '21:00' };
        const slots = (store, guests, times) => ({ ...store, availability: {
            date: conditions.date, guests, fromTime: conditions.fromTime, untilTime: conditions.untilTime,
            dayBooking: false, available: true, times, totalTimes: times.length,
        } });
        const selected = { ...conditions, storePublicId: second.publicId };
        const send = streamLocalAiTurn.mockResolvedValueOnce({ message: '두 곳에 자리가 있어요.', searchContext: conditions,
            stores: [slots(first, 2, ['18:00']), slots(second, 2, ['18:30', '20:00'])] })
            .mockResolvedValueOnce({ message: '예약 가능 시간은 18:30, 20:00예요.', searchContext: selected,
                stores: [slots(second, 2, ['18:30', '20:00'])] })
            .mockResolvedValueOnce({ message: '세 분은 20:00에 예약할 수 있어요.', searchContext: { ...selected, guests: 3 },
                stores: [slots(second, 3, ['20:00'])] });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        const submit = () => fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        fireEvent.change(input, { target: { value: '내일 저녁 성수에서 2명 가능한 카페 찾아줘' } });
        submit();
        expect(await screen.findByRole('link', { name: /모의 솔카페/ })).toHaveTextContent('예약 가능 · 18:00');
        expect(screen.getByRole('link', { name: /모의 숲카페/ })).toHaveTextContent('예약 가능 · 18:30 · 20:00');
        expect(screen.queryByRole('button', { name: /모의 숲카페 선택/ })).not.toBeInTheDocument();
        fireEvent.change(input, { target: { value: '모의 숲카페' } });
        submit();
        await screen.findByText('예약 가능 시간은 18:30, 20:00예요.');
        fireEvent.change(input, { target: { value: '그럼 3명은?' } });
        submit();
        await screen.findByText('세 분은 20:00에 예약할 수 있어요.');
        expect(send.mock.calls[2][0]).toMatchObject({ question: '그럼 3명은?', previous: { availabilityLookup: true }, searchContext: selected });
        const reply = within(screen.getAllByRole('group', { name: 'AI 도우미 답변' }).at(-1));
        expect(reply.queryByRole('link', { name: /모의 숲카페/ })).not.toBeInTheDocument();
        expect(reply.queryByText(/18:30|모의 솔카페/)).not.toBeInTheDocument();
        expect(getLocalAiConversation(73).state.getState().searchContext).toEqual({ ...selected, guests: 3 });
    });

    it.each([
        [0, false, 'CONFIRMED', '예약이 확정됐어요.'],
        [10_000, true, 'PENDING', '예약을 신청했어요. 내 예약에서 예약금을 결제해주세요.'],
    ])('submits an AI booking inline after one confirmation with a %i won deposit', async (depositAmount, needsConsent, status, outcome) => {
        useAuthStore.getState().login({ id: 73, role: 'ADMIN', termsAgreed: true });
        const storePublicId = 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5';
        const date = dayjs().add(2, 'day').format('YYYY-MM-DD');
        const notice = { version: 'fixture-v1', hash: 'fixture-notice-hash' };
        vi.spyOn(api, 'get').mockImplementation(async path => {
            if (path === '/api/ai/status') return { available: true };
            if (path === '/api/reservations/availability') return [{ time: '11:00', available: true, remainingCapacity: 3 }];
            if (path === '/api/reservations/notices/381') return { ...notice, enabled: needsConsent };
            if (path === '/api/reservations/admission') return null;
            if (path === '/api/service-admission') throw Object.assign(new Error('Optional admission is off'), { status: 404 });
            throw new Error(`Unexpected read ${path}`);
        });
        const post = vi.spyOn(api, 'post').mockImplementation(async path => {
            if (path === '/api/reservations') return { id: 450, depositAmount, status, depositPaid: false };
            throw new Error(`Unexpected submission ${path}`);
        });
        storeService.getStoreById.mockResolvedValueOnce({ id: 381, publicId: storePublicId, name: '모의 카페', bookingType: 'SESSION', noShowDeposit: depositAmount });
        streamLocalAiTurn.mockResolvedValueOnce({ message: '예약 조건을 확인하고 신청할 수 있어요.', bookingDraft: {
            storePublicId, date, time: '11:00', guests: 2, expiresAt: Date.now() + 60_000,
        } });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }), { target: { value: '11시로 예약해줄 수 있어?' } });
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        const reply = within(await screen.findByRole('group', { name: 'AI 도우미 답변' }));
        await reply.findByText(/‘예약 신청해 주세요’라고 답해 주세요/);
        expect(reply.queryByRole('button', { name: '예약 신청하기' })).toBeNull();
        expect(reply.getByText('모의 카페')).toBeInTheDocument();
        expect(reply.getByText(`${date} · 11:00 · 2명`)).toBeInTheDocument();
        expect(screen.queryByRole('dialog', { name: '예약 신청' })).toBeNull();
        expect(screen.queryByRole('button', { name: '예약 확인하기' })).toBeNull();
        expect(storeService.getStoreById).toHaveBeenCalledWith(storePublicId);
        expect(post).not.toHaveBeenCalled();
        const confirmInChat = () => {
            fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }),
                { target: { value: '네, 예약 신청해 주세요.' } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        if (depositAmount) expect(reply.getByText(/예약금 10,000원/)).toBeInTheDocument();
        if (needsConsent) {
            confirmInChat();
            expect(await reply.findByText('예약 안내와 필수 동의를 먼저 확인해 주세요.')).toBeInTheDocument();
            expect(post).not.toHaveBeenCalled();
            fireEvent.click(await reply.findByRole('checkbox', { name: /예약·취소·환불 조건/ }));
            fireEvent.click(reply.getByRole('checkbox', { name: /가게에 예약 정보를 제공/ }));
            await reply.findByText(/‘예약 신청해 주세요’라고 답해 주세요/);
            expect(post).not.toHaveBeenCalled();
        }
        confirmInChat();
        expect(await screen.findByText(outcome)).toBeInTheDocument();
        expect(streamLocalAiTurn).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenCalledExactlyOnceWith('/api/reservations', expect.objectContaining({
            storeId: 381, reservationDate: date, reservationTime: '11:00', guestCount: 2, requestId: expect.any(String),
            ...(needsConsent && { legalConsent: { version: notice.version, noticeHash: notice.hash, privacyAccepted: true, conditionsAccepted: true } }),
        }), undefined);
        expect(screen.getByRole('heading', { name: 'AI 도우미' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '내 예약에서 보기' })).toHaveAttribute('href', '/my-reservations');
    });

    it('selects a booking in chat and asks again when cancellation terms change', async () => {
        const memberId = 74;
        const booking = { id: 451, memberId, storeName: '모의 예약 장소', reservationDate: '2030-01-02',
            reservationTime: '11:00', guestCount: 2, status: 'CONFIRMED', depositPaid: true };
        useAuthStore.getState().login({ id: memberId, role: 'ADMIN', termsAgreed: true });
        let refundAmount = 10_000;
        vi.spyOn(api, 'get').mockImplementation(async path => {
            if (path === '/api/ai/status') return { available: true };
            if (path === '/api/reservations/my/page') return page([booking]);
            if (path === '/api/reservations/451') return booking;
            if (path === '/api/payment/refund-preview/451') return { refundAmount, reason: '취소 조건' };
            throw new Error(`Unexpected read ${path}`);
        });
        const cancel = vi.spyOn(api, 'patch').mockResolvedValue({ paymentOutcome: 'REFUND_PENDING' });
        streamLocalAiTurn.mockResolvedValueOnce({ message: '취소할 예약이 몇 번인가요?',
            reservationAction: { kind: 'CANCEL', expiresAt: Date.now() + 60_000 } });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const send = text => {
            fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }), { target: { value: text } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        send('예약을 취소하고 싶어요.');
        await screen.findByText('1번 · 모의 예약 장소');
        expect(cancel).not.toHaveBeenCalled();
        send('1번');
        await screen.findByText(/10,000원 환불 예상/);
        expect(screen.queryByRole('button', { name: '예약 취소하기' })).toBeNull();
        expect(cancel).not.toHaveBeenCalled();
        refundAmount = 5_000;
        send('예약 취소해 주세요.');
        await screen.findByText(/5,000원 환불 예상/);
        expect(cancel).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toBeEnabled());
        send('네, 취소해 주세요.');
        expect(await screen.findByText('예약이 취소됐어요. 환불을 진행 중이에요.')).toBeInTheDocument();
        expect(cancel).toHaveBeenCalledExactlyOnceWith('/api/reservations/451/cancel');
        expect(streamLocalAiTurn).toHaveBeenCalledTimes(1);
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

    it('continues from one exchange and keeps private reservation rows out of the next model request', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', termsAgreed: true });
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        const send = streamLocalAiTurn
            .mockResolvedValueOnce({ message: '최근 신청한 예약이에요.', reservations: [
                { storeName: '테스트 공방', date: '2027-02-09', time: '11:30', status: 'CONFIRMED' },
            ] })
            .mockResolvedValueOnce({ message: '공개 가게를 찾아드릴 수 있어요.' })
            .mockResolvedValueOnce({ message: '가게 이름이나 동네를 알려주세요.' });
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const ask = question => {
            fireEvent.change(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' }), { target: { value: question } });
            fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        };
        ask('내 예약 보여줘');
        expect(screen.getByRole('status', { name: '내 예약에 관한 질문을 읽고 있어요' })).toBeInTheDocument();
        expect(await screen.findByText('테스트 공방')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '내 예약에서 보기' })).toHaveAttribute('href', '/my-reservations');
        ask('다른 도구는 뭐가 있어?');
        expect(await screen.findByText('공개 가게를 찾아드릴 수 있어요.')).toBeInTheDocument();
        expect(send.mock.calls[1][0].previous).toEqual({ question: '내 예약 보여줘', answer: '최근 신청한 예약이에요.' });
        ask('좀 더 자세히 알려줘');
        expect(await screen.findByText('가게 이름이나 동네를 알려주세요.')).toBeInTheDocument();
        expect(send.mock.calls[2][0].previous).toEqual({ question: '다른 도구는 뭐가 있어?', answer: '공개 가게를 찾아드릴 수 있어요.' });
    });

    it('discards an in-flight AI reply and draft when the signed-in member changes', async () => {
        const member = id => ({ id, role: 'ADMIN', email: `admin${id}@example.test`, termsAgreed: true });
        useAuthStore.getState().login(member(7));
        vi.spyOn(api, 'get').mockResolvedValue({ available: true });
        let finish;
        const send = streamLocalAiTurn.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        renderMessenger({ surface: 'panel' });
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        const input = screen.getByRole('textbox', { name: 'AI 도우미에게 질문' });
        fireEvent.change(input, { target: { value: '첫 계정 질문' } });
        fireEvent.click(screen.getByRole('button', { name: 'AI로 질문 보내기' }));
        await waitFor(() => expect(send).toHaveBeenCalledOnce());
        fireEvent.change(input, { target: { value: '첫 계정 초안' } });
        act(() => useAuthStore.getState().login(member(8)));
        expect(send.mock.calls[0][1].signal.aborted).toBe(true);
        await act(async () => finish({ message: '첫 계정의 늦은 답변' }));
        fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
        expect(screen.getByRole('textbox', { name: 'AI 도우미에게 질문' })).toHaveValue('');
        expect(screen.getByRole('log', { name: 'AI 도우미 대화' })).not.toHaveTextContent('첫 계정');
    });

    it('cancels an AI submission waiting on browser storage as soon as deletion is confirmed', async () => {
        useAuthStore.getState().login({ id: 7, role: 'ADMIN', email: 'admin7@example.test' });
        vi.stubGlobal('indexedDB', {});
        vi.spyOn(aiHistory, 'readAiHistory').mockResolvedValue({ turns: [], hasOlder: false });
        let saved, deleted;
        vi.spyOn(aiHistory, 'writeAiTurn').mockImplementation(() => new Promise(resolve => { saved = resolve; }));
        vi.spyOn(aiHistory, 'deleteAiHistory').mockImplementation(() => new Promise(resolve => { deleted = resolve; }));
        const send = vi.spyOn(api, 'post').mockRejectedValue(new Error('Unexpected request'));
        const conversation = getLocalAiConversation(7);
        conversation.setDraft('저장 중인 질문');
        const sending = conversation.ask();
        await waitFor(() => expect(saved).toBeTypeOf('function'));
        conversation.setDraft('작성 중인 질문');
        const clearing = conversation.clear();
        saved(true);
        await sending;
        expect(send).not.toHaveBeenCalled();
        expect(streamLocalAiTurn).not.toHaveBeenCalled();
        deleted();
        await clearing;
        expect(conversation.state.getState()).toMatchObject({ turns: [], pendingId: null, draft: '작성 중인 질문' });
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
        attachmentService.checkAttachmentAccess.mockResolvedValueOnce(null);
        fireEvent.click(screen.getByRole('button', { name: '파일 내려받기: guide.pdf' }));
        await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
        expect(download.mock.instances[1].download).toBe('guide.pdf');
        expect(attachmentService.getFile).toHaveBeenCalledOnce();
        expect(attachmentService.checkAttachmentAccess).toHaveBeenCalledWith('/api/chat/files/10', expect.any(AbortSignal));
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

    it('대화에서 홈으로 돌아갈 때 달력은 목록과 함께 퇴장하고 닫기는 움직이지 않아요', async () => {
        useMessengerStore.getState().showConversations();
        const { container } = renderMessenger({ surface: 'page', onClose: vi.fn() });
        const calendar = (await screen.findByRole('button', { name: '알림 대화 숨기기' })).closest('.reserve-messenger-notification-shortcut');
        const list = container.querySelector('.reserve-messenger-list');
        const close = screen.getByRole('button', { name: '메시지 닫기' });
        const finishList = captureScreenExit(list);
        const finishCalendar = captureScreenExit(calendar);
        captureScreenExit(close);
        fireEvent.click(screen.getByRole('button', { name: '홈', exact: true }));
        expect(calendar).toHaveAttribute('inert');
        expect(calendar.animate).toHaveBeenCalledExactlyOnceWith(...list.animate.mock.calls[0]);
        expect(close.animate).not.toHaveBeenCalled();
        await finishList();
        expect(calendar).toBeInTheDocument();
        await finishCalendar();
        expect(calendar).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '메시지 닫기' })).toBeEnabled();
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

    const findLoadedMessage = id => screen.findByText(`이전 ${id}`, { selector: `[data-message-id="${id}"] span` });

    it.each(profileLongChats ? [50, 200, 500] : [50])(
        'keeps %i loaded messages out of draft updates and sends the current text', async count => {
            const createdAt = new Date().toISOString();
            chatService.getSupport.mockResolvedValue({ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true,
                messages: Array.from({ length: count }, (_, i) => ({ id: i + 1, senderRole: 'ADMIN', content: `이전 ${i + 1}`, createdAt })) });
            chatService.sendSupport.mockResolvedValue({ id: count + 1, senderRole: 'MEMBER', content: '보낼 메시지 8', createdAt });
            const { container } = renderMessenger();
            await findLoadedMessage(count);
            expect(container.querySelectorAll('[data-message-id]')).toHaveLength(count);
            // 말풍선마다 있는 메뉴 버튼을 훑는 시간이 입력 성능 측정에 섞이지 않게 해요.
            const composer = within(container.querySelector('.reserve-chat-composer'));
            const input = composer.getByRole('textbox');
            const mount = profileMessages.mock.calls.find(([, phase]) => phase === 'mount')?.[2];
            expect(mount).toBeDefined();
            profileMessages.mockClear();

            for (let i = 1; i <= 8; i += 1) fireEvent.change(input, { target: { value: `보낼 메시지 ${i}` } });
            const updates = profileMessages.mock.calls.map(([, , duration]) => duration).toSorted((a, b) => a - b);
            if (profileLongChats) {
                console.info(`Chat profile: ${count} messages, mount ${mount.toFixed(1)} ms, ${updates.length} list updates while typing, median ${(updates[Math.floor(updates.length / 2)] ?? 0).toFixed(1)} ms`);
            }
            expect(updates).toHaveLength(0);

            fireEvent.click(composer.getByRole('button', { name: '보내기', exact: true }));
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
        await findLoadedMessage(500);
        const body = container.querySelector('.reserve-messenger-thread-body');
        Object.defineProperty(body, 'scrollHeight', { get: () => body.querySelectorAll('[data-message-id]').length * 36 });
        body.scrollTop = 180;
        profileMessages.mockClear();

        const history = within(body.querySelector('.reserve-messenger-history-action'));
        fireEvent.click(history.getByRole('button', { name: '이전 메시지 보기' }));
        await findLoadedMessage(1);
        expect(chatService.getHistory).toHaveBeenCalledExactlyOnceWith(1, 51, 50);
        expect(body.scrollTop).toBe(180 + 50 * 36);
        expect(body.querySelectorAll('[data-message-id]')).toHaveLength(500);
        const total = profileMessages.mock.calls.reduce((sum, [, , duration]) => sum + duration, 0);
        console.info(`Chat profile: prepend 50 to 450 messages, ${profileMessages.mock.calls.length} list updates, ${total.toFixed(1)} ms total`);
    }, 20_000);

    it('알림 대화를 숨기면 빗금 달력을 표시하고 같은 버튼으로 복원해요', async () => {
        useMessengerStore.getState().showConversations();
        const { container } = renderMessenger({ surface: 'panel' });
        const notificationRow = /^RESERVE 알림\s*예약 상태, 일정과 공지/;
        expect(screen.getByRole('button', { name: notificationRow })).toBeInTheDocument();
        const calendar = screen.getByRole('button', { name: '알림 대화 숨기기' });
        expect(calendar.querySelector('.anticon-calendar svg')).toBeInTheDocument();
        fireEvent.click(calendar);
        const shortcut = screen.getByRole('button', { name: '알림 대화 표시하기' });
        expect(shortcut).toBe(calendar);
        expect(shortcut.querySelector('.anticon-calendar-off svg')).toBeInTheDocument();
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
        expect(shortcut.querySelector('.anticon-calendar svg')).toBeInTheDocument();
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
        fireEvent.click(filters.getByRole('radio', { name: '안 읽음' }));
        expect(filters.getByRole('radio', { name: '전체' })).toBeChecked();
        expect(screen.getByRole('button', inquiry)).toBeInTheDocument();
        expect(screen.getByRole('button', read)).toBeInTheDocument();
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
        const search = input.closest('.reserve-messenger-store-search');
        const filters = search.querySelector('.reserve-messenger-search-filters');
        expect(search).toHaveClass('reserve-search-page--entering');
        expect(filters).toHaveClass('reserve-search-motion-content');
        const stores = within(filters).getByRole('radio', { name: '가게' });
        fireEvent.click(stores);
        expect(stores).toBeChecked();
        fireEvent.click(stores);
        expect(within(filters).getByRole('radio', { name: '전체' })).toBeChecked();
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
        const restoredInput = await screen.findByRole('searchbox', { name: '대화 상대, 메시지, 가게 검색' });
        expect(restoredInput).toHaveValue('공방');
        await waitFor(() => expect(screen.getByRole('button', { name: '이웃 공방, 문의 시작' })).toHaveFocus());
        expect(container.querySelector('.reserve-messenger-store-search .reserve-messenger-list-scroll').scrollTop).toBe(88);
        expect(chatService.sendStore).not.toHaveBeenCalled();
        const restoredSearch = restoredInput.closest('.reserve-messenger-store-search');
        const restoredFilters = restoredSearch.querySelector('.reserve-messenger-search-filters');
        fireEvent.click(screen.getByRole('button', { name: '취소' }));
        expect(restoredSearch).toHaveClass('reserve-search-page--leaving');
        expect(restoredSearch).toHaveAttribute('inert');
        expect(restoredFilters).toHaveClass('reserve-search-motion-content');
        expect(restoredFilters).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: '채팅 검색' })).toBeInTheDocument();
        expect(restoredFilters).not.toBeInTheDocument();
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

    describe('모바일 스와이프', () => {
        const finger = (clientX, clientY = 140, identifier = 1) => ({ clientX, clientY, identifier });
        const swipe = (target, from, to, y = 140) => {
            fireEvent.touchStart(target, { touches: [finger(from)] });
            const allowed = fireEvent.touchMove(target, { touches: [finger(to, y)] });
            fireEvent.touchEnd(target, { touches: [], changedTouches: [finger(to, y)] });
            return allowed;
        };
        beforeEach(() => {
            Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
            useMessengerStore.getState().showHome();
        });

        it('홈·대화·설정 사이를 한 탭씩 넘기고 맨 끝에서 멈춰요', async () => {
            const { container } = renderMessenger();
            const active = () => container.querySelector('.reserve-messenger-footer [aria-current="page"]');
            const slide = (selector, left) => swipe(container.querySelector(selector), left ? 260 : 100, left ? 100 : 260);
            expect(slide('.reserve-messenger-home-scroll', false)).toBe(true);
            expect(active()).toHaveAccessibleName('홈');
            expect(slide('.reserve-messenger-home-scroll', true)).toBe(false);
            expect(active()).toHaveAccessibleName('대화');
            slide('.reserve-messenger-list-scroll', true);
            expect(active()).toHaveAccessibleName('설정');
            expect(slide('.reserve-messenger-settings-scroll', true)).toBe(true);
            slide('.reserve-messenger-settings-scroll', false);
            expect(active()).toHaveAccessibleName('대화');
            slide('.reserve-messenger-list-scroll', false);
            await waitFor(() => expect(active()).toHaveAccessibleName('홈'));
            expect(chatService.getSupport).not.toHaveBeenCalled();
        });

        it('화면 가장자리·세로 이동·가로 스크롤·열린 시트와 여러 손가락은 가로채지 않아요', () => {
            const { container } = renderMessenger();
            const home = container.querySelector('.reserve-messenger-home-scroll');
            expect(swipe(home, 380, 140)).toBe(true);
            expect(swipe(home, 250, 130, 340)).toBe(true);
            expect(swipe(screen.getByRole('button', { name: '고객지원에 문의' }), 260, 100)).toBe(true);
            fireEvent.touchStart(home, { touches: [finger(260)] });
            fireEvent.touchMove(home, { touches: [finger(220)] });
            fireEvent.scroll(home);
            fireEvent.touchEnd(home, { touches: [], changedTouches: [finger(100)] });
            fireEvent.touchStart(home, { touches: [finger(260)] });
            fireEvent.touchStart(home, { touches: [finger(260), finger(200, 140, 2)] });
            expect(fireEvent.touchMove(home, { touches: [finger(100)] })).toBe(true);
            fireEvent.touchEnd(home, { touches: [], changedTouches: [finger(100)] });
            document.documentElement.dataset.reserveModalOpen = 'true';
            try { expect(swipe(home, 260, 100)).toBe(true); }
            finally { delete document.documentElement.dataset.reserveModalOpen; }
            Object.defineProperties(home, { scrollWidth: { value: 650 }, clientWidth: { value: 390 } });
            home.style.overflowX = 'auto';
            expect(swipe(home.querySelector('p'), 260, 100)).toBe(true);
            expect(useMessengerStore.getState().view).toBe('home');
        });

        it('일반 대화는 말풍선 답장과 입력을 지키고 여백을 오른쪽으로 밀 때만 목록으로 돌아가요', async () => {
            chatService.getSupport.mockResolvedValue({
                roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true, messageRepliesEnabled: true,
                messages: [{ id: 21, senderRole: 'ADMIN', content: '답장할 메시지', createdAt: new Date().toISOString() }],
            });
            const onClose = vi.fn();
            const { container } = renderMessenger({ onClose });
            fireEvent.click(screen.getByRole('button', { name: '고객지원에 문의' }));
            const text = await screen.findByText('답장할 메시지');
            const body = text.closest('.reserve-messenger-thread-body');
            const thread = body.closest('.reserve-messenger-thread');
            const input = screen.getByRole('textbox', { name: '메시지 입력' });
            swipe(text, 100, 260);
            expect(container.querySelector('.reserve-chat-reply-draft')).toHaveTextContent('답장할 메시지');
            expect(input).toHaveFocus();
            fireEvent.compositionStart(input);
            expect(swipe(input, 100, 260)).toBe(true);
            expect(swipe(body, 100, 260)).toBe(true);
            fireEvent.compositionEnd(input);
            input.blur();
            expect(swipe(body, 18, 260)).toBe(true);
            expect(swipe(body, 260, 100)).toBe(true);
            expect(thread.closest('.reserve-messenger')).not.toHaveClass('is-returning-to-list');
            swipe(body, 100, 260);
            expect(thread.closest('.reserve-messenger')).toHaveClass('is-returning-to-list');
            finishThreadAnimation(thread);
            expect(useMessengerStore.getState().activeThread).toBe(false);
            expect(onClose).not.toHaveBeenCalled();
            expect(chatService.sendReply).not.toHaveBeenCalled();
        });

        it('AI 대화 여백을 오른쪽으로 밀면 대화를 연 홈과 기존 버튼 초점으로 돌아가요', async () => {
            useAuthStore.getState().login({ id: 7, role: 'ADMIN', name: '관리자' });
            useMessengerStore.getState().syncIdentity(messengerIdentityOf(useAuthStore.getState()));
            useMessengerStore.getState().showHome();
            vi.spyOn(api, 'get').mockResolvedValue({ available: true, pilot: true, providerName: '검증용 AI' });
            vi.spyOn(aiHistory, 'readAiHistory').mockResolvedValue({ turns: [], hasOlder: false });
            const { container } = renderMessenger();
            fireEvent.click(await screen.findByRole('button', { name: 'AI 도우미' }));
            const body = container.querySelector('.reserve-messenger-ai .reserve-messenger-thread-body');
            expect(swipe(body, 260, 100)).toBe(true);
            swipe(body, 100, 260);
            expect(await screen.findByRole('button', { name: 'AI 도우미' })).toHaveFocus();
            expect(streamLocalAiTurn).not.toHaveBeenCalled();
        });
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

    it('reopens the conversation with its cached photo once the fresh thread arrives', async () => {
        const thumbnailUrl = '/api/chat/images/109/thumbnail';
        const getImage = vi.spyOn(attachmentService, 'getImage').mockResolvedValue({ blob: new Blob(['photo'], { type: 'image/jpeg' }) });
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumbnail');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback) { this.callback = callback; }
            observe(target) { this.callback([{ target, isIntersecting: true }]); }
            disconnect() {}
        });
        chatService.listConversations.mockResolvedValue(page([{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER',
            counterpartName: 'RESERVE 고객지원', unread: 0 }]));
        chatService.getSupport.mockImplementation(async () => ({ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER',
            title: 'RESERVE 고객지원', canSend: true, messages: [{ id: 109, senderRole: 'ADMIN', content: '',
                createdAt: '2026-11-27T12:00:00', imageUrl: '/api/chat/images/109', imageThumbnailUrl: thumbnailUrl }] }));
        useMessengerStore.getState().showConversations();
        const { container } = renderMessenger({ surface: 'panel' });
        const open = async () => fireEvent.click(await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ }));
        const thread = () => container.querySelector('.reserve-messenger-thread');

        await open();
        fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
        finishThreadAnimation(thread());
        fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
        finishThreadAnimation(thread());
        await waitFor(() => expect(screen.queryByAltText('대화에 첨부한 사진')).toBeNull());
        await open();

        expect(await screen.findByAltText('대화에 첨부한 사진')).toHaveAttribute('src', 'blob:thumbnail');
        expect(screen.queryByLabelText('사진을 불러오는 중')).toBeNull();
        expect(chatService.getSupport).toHaveBeenCalledTimes(2);
        expect(getImage.mock.calls.map(([url]) => url)).toEqual([thumbnailUrl]);
        expect(attachmentService.checkAttachmentAccess).not.toHaveBeenCalled();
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

    it('applies quiet mode and silent fixed-copy notifications without changing the conversation list preference', async () => {
        const NotificationApi = vi.fn(function () { this.close = vi.fn(); });
        NotificationApi.permission = 'granted';
        NotificationApi.requestPermission = vi.fn();
        vi.stubGlobal('Notification', NotificationApi);
        vi.stubGlobal('isSecureContext', true);
        vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        useMessengerStore.getState().showSettings();
        const view = renderMessenger();
        const changeFromAnotherTab = (key, value) => act(() => {
            localStorage.setItem(key, value);
            window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
        });
        try {
            fireEvent.click(screen.getByRole('switch', { name: 'PC 알림음' }));
            fireEvent.click(screen.getByRole('switch', { name: '방해 금지' }));
            expect(screen.getByRole('switch', { name: '메시지 미리보기' })).toHaveAttribute('aria-checked', 'true');
            fireEvent.click(screen.getByRole('button', { name: 'PC 알림 켜기' }));
            await screen.findByRole('button', { name: 'PC 알림 끄기' });
            fireEvent.click(screen.getByRole('button', { name: '홈' }));
            fireEvent.click(await screen.findByRole('button', { name: '고객지원에 문의' }));
            await waitFor(() => expect(chatService.pollRoom).toHaveBeenCalled());
            chatService.pollRoom.mockResolvedValueOnce([{ id: 2, senderRole: 'ADMIN', content: '방해 금지 중 받은 글' }]);
            fireEvent.focus(window);
            expect(await screen.findByText('방해 금지 중 받은 글')).toBeInTheDocument();
            expect(NotificationApi).not.toHaveBeenCalled();
            changeFromAnotherTab('reserve:chat-quiet', 'off');
            chatService.pollRoom.mockResolvedValueOnce([{ id: 3, senderRole: 'ADMIN', content: '알림음 없이 받은 글' }]);
            fireEvent.focus(window);
            await waitFor(() => expect(NotificationApi).toHaveBeenCalledExactlyOnceWith('RESERVE 새 메시지', {
                body: '새 메시지가 도착했어요. RESERVE에서 확인해주세요.', tag: 'reserve-chat', silent: true,
            }));
        } finally {
            view.unmount();
            changeFromAnotherTab('reserve:chat-sound', 'on');
            changeFromAnotherTab('reserve:chat-quiet', 'off');
        }
    });

    it('toggles PC alerts in the list and mutes only the current thread from its header', async () => {
        const NotificationApi = vi.fn();
        NotificationApi.permission = 'granted';
        NotificationApi.requestPermission = vi.fn();
        vi.stubGlobal('Notification', NotificationApi);
        vi.stubGlobal('isSecureContext', true);
        vi.spyOn(document, 'hasFocus').mockReturnValue(false);
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true, messages: [],
        });
        const { container } = renderMessenger({ surface: 'page' });
        const list = within(screen.getByRole('complementary', { name: '대화 목록' }));
        fireEvent.click(list.getByRole('button', { name: '전체 채팅 알림 켜기' }));
        const masterOn = await list.findByRole('button', { name: '전체 채팅 알림 끄기' });
        const thread = within(container.querySelector('.reserve-messenger-thread-heading'));
        const mute = await thread.findByRole('button', { name: '이 대화 알림 끄기' });
        await waitFor(() => expect(mute).toBeEnabled());
        fireEvent.click(mute);
        expect(thread.getByRole('button', { name: '이 대화 알림 켜기' })).toBeInTheDocument();
        expect(masterOn).toBeInTheDocument();

        await waitFor(() => expect(chatService.pollRoom).toHaveBeenCalled());
        chatService.pollRoom.mockResolvedValueOnce([{ id: 2, senderRole: 'ADMIN', content: '음소거 중 새 메시지' }]);
        fireEvent.focus(window);
        expect(await screen.findByText('음소거 중 새 메시지')).toBeInTheDocument();
        expect(NotificationApi).not.toHaveBeenCalled();

        fireEvent.click(masterOn);
        expect(list.getByRole('button', { name: '전체 채팅 알림 켜기' })).toBeInTheDocument();
        expect(thread.getByRole('button', { name: '이 대화 알림 켜기' })).toBeInTheDocument();
        expect(NotificationApi.requestPermission).not.toHaveBeenCalled();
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

    it.each([false, true])('confirms before deleting my history, retaining only a cleared room (leave=%s)', async leave => {
        const room = { roomId: 12, type: 'STORE', storeId: 42, title: '테스트 공방', viewerRole: 'MEMBER', canSend: true };
        chatService.getStore.mockResolvedValueOnce({
            ...room, messages: [{ id: 41, content: '삭제 전 내 메시지', senderRole: 'MEMBER', createdAt: '2026-01-01T10:00:00' }],
        }).mockResolvedValue({ ...room, messages: [] });
        useMessengerStore.setState({ selection: { kind: 'store', storeId: 42 }, drafts: { 'store:42': '초안', 'store:56': '다른 방' } });
        const apiMethod = leave ? chatService.leave : chatService.clearMessages;
        apiMethod.mockResolvedValue(undefined);
        renderMessenger();
        await screen.findByText('삭제 전 내 메시지');
        const open = async () => {
            fireEvent.click(screen.getByRole('button', { name: '대화 관리' }));
            const item = await screen.findByText(leave ? '채팅방 나가기' : '대화 내용 삭제');
            expect(item.closest('[role="menu"]')?.querySelector('[role="menuitem"]')).not.toHaveFocus();
            fireEvent.click(item);
            return screen.findByRole('dialog');
        };
        const first = await open();
        expect(first).toHaveTextContent('상대방의 대화는 그대로 남아요');
        fireEvent.click(within(first).getByRole('button', { name: '취소' }));
        await finishConfirmation(first);
        expect(apiMethod).not.toHaveBeenCalled();
        expect(screen.getByText('삭제 전 내 메시지')).toBeVisible();
        const second = await open();
        fireEvent.click(within(second).getByRole('button', { name: leave ? '나가기' : '삭제' }));
        await waitFor(() => expect(apiMethod).toHaveBeenCalledExactlyOnceWith(12, 'MEMBER'));
        await waitFor(() => expect(screen.queryByText('삭제 전 내 메시지')).toBeNull());
        expect(useMessengerStore.getState().activeThread).toBe(!leave);
        expect(useMessengerStore.getState().drafts['store:42'] ?? '').toBe(leave ? '' : '초안');
        expect(useMessengerStore.getState().drafts['store:56']).toBe('다른 방');
        if (!leave) {
            await finishConfirmation(second);
            expect(await screen.findByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
            fireEvent.click(screen.getByRole('button', { name: '대화 관리' }));
            const clear = (await screen.findByText('대화 내용 삭제')).closest('[role="menuitem"]');
            expect(clear).toHaveAttribute('aria-disabled', 'true');
            fireEvent.click(clear);
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(apiMethod).toHaveBeenCalledOnce();
            expect(screen.getByText('내 목록에서 숨기기').closest('[role="menuitem"]')).not.toHaveAttribute('aria-disabled', 'true');
            expect(screen.getByText('채팅방 나가기').closest('[role="menuitem"]')).not.toHaveAttribute('aria-disabled', 'true');
        }
        expect(leave ? chatService.clearMessages : chatService.leave).not.toHaveBeenCalled();
    });

    it('allows clearing a hidden-only support thread once a new message arrives, without duplicate requests', async () => {
        const createdAt = new Date().toISOString();
        const room = { roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true };
        chatService.getSupport.mockResolvedValueOnce({ ...room, messages: [
            { id: 1, hidden: true, senderRole: 'ADMIN', content: null, createdAt },
        ] });
        chatService.sendSupport.mockResolvedValueOnce({ id: 2, senderRole: 'MEMBER', content: '새 대화', createdAt });
        let complete;
        chatService.clearMessages.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
        const user = userEvent.setup();
        renderMessenger();
        const menu = () => screen.getByRole('button', { name: '대화 관리' });
        await waitFor(() => expect(menu()).toBeEnabled());
        await user.click(menu());
        expect((await screen.findByText('대화 내용 삭제')).closest('[role="menuitem"]')).toHaveAttribute('aria-disabled', 'true');
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        await user.click(input);
        fireEvent.change(input, { target: { value: '새 대화' } });
        fireEvent.click(screen.getByRole('button', { name: '보내기' }));
        await waitFor(() => expect(input).toHaveValue(''));
        await waitFor(() => expect(menu()).toBeEnabled());
        await user.click(menu());
        const clear = (await screen.findByText('대화 내용 삭제')).closest('[role="menuitem"]');
        await waitFor(() => expect(clear).not.toHaveAttribute('aria-disabled', 'true'));
        fireEvent.click(clear);
        const dialog = await screen.findByRole('dialog');
        const submit = within(dialog).getByRole('button', { name: '삭제' });
        fireEvent.click(submit);
        fireEvent.click(submit);
        expect(chatService.clearMessages).toHaveBeenCalledExactlyOnceWith(1, 'MEMBER');
        await act(async () => complete());
        await finishConfirmation(dialog);
        expect(screen.queryByText('새 대화')).toBeNull();
        expect(chatService.clearMessages).toHaveBeenCalledOnce();
    });

    it('keeps a failed leave visible for another decision without deleting the draft or requesting twice', async () => {
        const room = { roomId: 77, type: 'STORE', storeId: 88, viewerRole: 'OWNER', title: '고객', messages: [], canSend: true };
        useAuthStore.getState().login({ id: 746, role: 'BUSINESS', termsAgreed: true });
        useMessengerStore.getState().openOwnerRoom(77);
        useMessengerStore.setState({ drafts: { 'owner:77': '답장 초안' } });
        chatService.getStoreInboxRoom.mockResolvedValue(room);
        let fail;
        chatService.leave.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
        renderMessenger();
        await screen.findByDisplayValue('답장 초안');
        fireEvent.click(screen.getByRole('button', { name: '대화 관리' }));
        fireEvent.click(await screen.findByText('채팅방 나가기'));
        const dialog = await screen.findByRole('dialog');
        const confirm = within(dialog).getByRole('button', { name: '나가기' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        expect(chatService.leave).toHaveBeenCalledExactlyOnceWith(77, 'OWNER');
        await act(async () => fail(new Error('offline')));
        await screen.findByText('채팅방에서 나가지 못했어요. 다시 시도해주세요.');
        expect(dialog).toBeVisible();
        expect(useMessengerStore.getState().activeThread).toBe(true);
        expect(useMessengerStore.getState().drafts['owner:77']).toBe('답장 초안');
        expect(chatService.leave).toHaveBeenCalledOnce();
        await waitFor(() => expect(confirm).not.toHaveClass('ant-btn-loading'));
        fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
        await finishConfirmation(dialog);
        expect(screen.getByDisplayValue('답장 초안')).toBeVisible();
        expect(chatService.leave).toHaveBeenCalledOnce();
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
