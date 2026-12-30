import React from 'react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import postcss from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { createStore } from 'zustand/vanilla';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import MessagesPage from '../../pages/member/MessagesPage';
import MessengerAvatar from './MessengerAvatar';
import MessengerBrandCover from './MessengerBrandCover';
import MessengerListHeading from './MessengerListHeading';
import MessengerHome from './MessengerHome';
import MessengerConversationRow from './MessengerConversationRow';
import MessengerContent from './MessengerContent';
import LocalAiAssistant from './LocalAiAssistant';
import * as localAi from '../../store/localAiConversation';
import ChatBubbleList from './ChatBubbleList';
import { conversationTitle, SUPPORT_LABEL } from './messengerIdentity';
import { getMessengerImageUrl, MESSENGER_BRAND_AVATAR, MESSENGER_COVER_IMAGE,
    MESSENGER_DARK_BRAND_AVATAR, MESSENGER_DARK_COVER_IMAGE } from './messengerImages';
import useTheme from '../../hooks/useTheme';
import { useChatBackground, useChatFlag, useChatFont } from '../../hooks/useChatPreferences';
import { getImageUrl } from '../../utils/image';
import { chatService } from '../../services';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';

const orbFrame = vi.hoisted(() => vi.fn());
vi.mock('thinking-orbs', () => ({ ThinkingOrb: ({ frame }) => { orbFrame(frame); return <canvas />; } }));

vi.mock('../../services', () => ({
    chatService: {
        getUnread: vi.fn(),
        listConversations: vi.fn(), listStoreInbox: vi.fn(),
        listAdminSupportInbox: vi.fn(), getAdminSupportRoom: vi.fn(),
        pollAdminSupportRoom: vi.fn(), markAdminSupportRead: vi.fn(), sendAdminSupportRoom: vi.fn(),
        getSupport: vi.fn(), sendSupport: vi.fn(), getStore: vi.fn(), sendStore: vi.fn(),
        getStoreInboxRoom: vi.fn(), sendStoreInbox: vi.fn(), pollRoom: vi.fn(),
        getHistory: vi.fn(), markRead: vi.fn(), setBlocked: vi.fn(), reportConversation: vi.fn(),
    },
}));

const clients = [];
const originalScrollIntoView = Element.prototype.scrollIntoView;
const page = content => ({ content, page: { number: 0, totalPages: 1, totalElements: content.length } });
const renderContent = props => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    clients.push(client);
    return render(<QueryClientProvider client={client}><AntApp><MemoryRouter initialEntries={['/messages']}>
        <MessengerContent {...props} />
    </MemoryRouter></AntApp></QueryClientProvider>);
};
const adminMessage = (id, changes = {}) => ({
    id, senderRole: 'ADMIN', senderName: '상담원 민', senderProfileImage: 'https://images.example.invalid/min.png',
    content: `안내 ${id}`, createdAt: `2026-09-14T12:00:0${id}Z`, ...changes,
});

beforeEach(() => {
    Object.values(chatService).forEach(mock => mock.mockReset());
    chatService.getUnread.mockResolvedValue({ messages: 0, notifications: 0 });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Element.prototype.scrollIntoView = vi.fn();
    useAuthStore.setState({ user: { id: 71, role: 'USER', name: '테스트 회원' }, isLoggedIn: true });
    useMessengerStore.setState({
        open: false, view: 'home', activeThread: false, selection: { kind: 'support' }, drafts: {},
        sessionIdentity: messengerIdentityOf(useAuthStore.getState()),
    });
    chatService.listConversations.mockResolvedValue(page([]));
    chatService.listStoreInbox.mockResolvedValue(page([]));
    chatService.listAdminSupportInbox.mockResolvedValue(page([]));
    chatService.getAdminSupportRoom.mockResolvedValue([]);
    chatService.pollAdminSupportRoom.mockResolvedValue([]);
    chatService.markAdminSupportRead.mockResolvedValue({});
    chatService.pollRoom.mockResolvedValue([]);
    chatService.markRead.mockResolvedValue({});
    chatService.getSupport.mockResolvedValue({
        roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true, messages: [],
    });
});
afterEach(() => {
    clients.splice(0).forEach(client => client.clear());
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
    else delete Element.prototype.scrollIntoView;
});

describe('messenger image display boundary', () => {
    it.each([
        'javascript:alert(1)', 'data:image/svg+xml,<svg onload="alert(1)"/>',
        'blob:https://reserve.it.kr/avatar', 'file:///tmp/avatar.png', 'ftp://images.example.invalid/avatar.png',
        'https://member:password@images.example.invalid/avatar.png',
        'http://member:password@localhost/avatar.png', 'http://images.example.invalid/avatar.png',
    ])('rejects %s without using it as an image source', source => {
        expect(getMessengerImageUrl(source)).toBeNull();
        const { container } = render(<MessengerAvatar imageSrc={source} />);
        expect(container.querySelector('img')).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(container.querySelector('.reserve-messenger-avatar')).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelector('a, button')).toBeNull();
    });

    it.each([null, undefined, '', '   ', 42, {}])('uses the explicit fallback for absent or non-string input %s', source => {
        expect(getMessengerImageUrl(source, MESSENGER_COVER_IMAGE)).toBe(MESSENGER_COVER_IMAGE);
    });

    it('versions the messenger cover by its actual contents', () => {
        const revision = createHash('sha256').update(readFileSync(resolve(cwd(), 'public/images/messenger-cover-light.png')))
            .digest('hex').slice(0, 12);
        expect(MESSENGER_COVER_IMAGE).toBe(`/images/messenger-cover-light.png?v=${revision}`);
        expect(getMessengerImageUrl(MESSENGER_COVER_IMAGE)).toBe(MESSENGER_COVER_IMAGE);
    });

    it('switches the brand cover and default support avatar with the app theme', () => {
        const { result } = renderHook(() => useTheme());
        const initialTheme = result.current.theme;
        const photo = 'https://images.example.invalid/operator.png';
        const { container } = render(<><MessengerBrandCover /><MessengerAvatar /><MessengerAvatar imageSrc={photo} /></>);
        const sources = () => [...container.querySelectorAll('img')].map(img => img.getAttribute('src'));
        try {
            act(() => result.current.setTheme('dark'));
            expect(sources()).toEqual([MESSENGER_DARK_COVER_IMAGE, MESSENGER_DARK_BRAND_AVATAR, photo]);
            act(() => result.current.setTheme('light'));
            expect(sources()).toEqual([MESSENGER_COVER_IMAGE, MESSENGER_BRAND_AVATAR, photo]);
        } finally {
            act(() => result.current.setTheme(initialTheme));
        }
    });

    it('keeps local brand assets, HTTPS profiles and same-origin development photos displayable', () => {
        for (const source of ['/icons/RESERVE_logo.png', '/images/operator.png', '/og-image.png']) {
            expect(getMessengerImageUrl(source)).toBe(source);
        }
        expect(getMessengerImageUrl(' https://images.example.invalid/operator.png '))
            .toBe('https://images.example.invalid/operator.png');
        const ownPhoto = `${window.location.origin}/profile-photo.png`;
        expect(getMessengerImageUrl(ownPhoto)).toBe(ownPhoto);
        vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
        expect(getMessengerImageUrl('http://localhost:8080/uploads/operator.png'))
            .toBe('http://localhost:8080/uploads/operator.png');
        const uploaded = getImageUrl('/uploads/operator.png');
        vi.stubEnv('VITE_API_BASE_URL', new URL(uploaded, window.location.origin).origin);
        expect(getMessengerImageUrl('/uploads/operator.png')).toBe(new URL(uploaded, window.location.origin).href);
    });

    it('falls back from a failed profile to the brand and then an icon, and retries a changed source', () => {
        const { container, rerender } = render(<MessengerAvatar imageSrc="https://images.example.invalid/first.png" />);
        let image = container.querySelector('img');
        expect(image).toHaveAttribute('alt', '프로필');
        expect(image).toHaveAttribute('draggable', 'false');
        expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
        fireEvent.error(image);
        image = container.querySelector('img');
        expect(image).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        fireEvent.error(image);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.anticon-customer-service')).toBeInTheDocument();
        rerender(<MessengerAvatar imageSrc="https://images.example.invalid/first.png" />);
        expect(container.querySelector('img')).toBeNull();
        rerender(<MessengerAvatar imageSrc="https://images.example.invalid/second.png" />);
        expect(container.querySelector('img')).toHaveAttribute('src', 'https://images.example.invalid/second.png');
        expect(container.querySelector('.anticon-customer-service')).toBeNull();
    });

    it('does not repeatedly request a failed default brand avatar', () => {
        const { container } = render(<MessengerAvatar />);
        fireEvent.error(container.querySelector('img'));
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.anticon-customer-service')).toBeInTheDocument();
    });

    it('uses a store icon rather than the support brand when a store photo is unsafe or fails', () => {
        const { container, rerender } = render(<MessengerAvatar variant="store" imageSrc="javascript:alert(1)" />);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.anticon-shop')).toBeInTheDocument();
        rerender(<MessengerAvatar variant="store" imageSrc="https://images.example.invalid/store.jpg" />);
        fireEvent.error(container.querySelector('img'));
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.anticon-shop')).toBeInTheDocument();
    });

    it('uses a member photo for a person avatar and falls back to the person icon', () => {
        const source = 'https://images.example.invalid/member.jpg';
        const { container } = render(<MessengerAvatar variant="person" imageSrc={source} />);
        expect(container.querySelector('img')).toHaveAttribute('src', source);
        fireEvent.error(container.querySelector('img'));
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('.anticon-user')).toBeInTheDocument();
    });

    it.each(['brand', 'store', 'person'])('reuses the account avatar circle for %s photos without changing the outer size', variant => {
        const { container } = render(<MessengerAvatar variant={variant} imageSrc="https://images.example.invalid/profile.png" />);
        const outer = container.querySelector('.reserve-messenger-avatar');
        expect(outer.firstElementChild).toHaveStyle({ width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden' });
        expect(outer.querySelector('img')).toHaveStyle({ objectFit: 'cover', position: 'absolute', inset: '0' });
        expect(outer).toHaveAttribute('aria-hidden', 'true');
        expect(outer.querySelector('a,button')).toBeNull();
    });

    it('keeps avatar cropping circular in base, sender and mobile header rules', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        for (const selector of ['.reserve-messenger-avatar', '.reserve-chat-sender-avatar-slot .reserve-messenger-avatar', '.reserve-messenger-thread-avatar']) {
            const radii = [];
            css.walkRules(rule => {
                if (rule.selectors.includes(selector)) rule.walkDecls('border-radius', declaration => radii.push(declaration.value));
            });
            expect(radii.length).toBeGreaterThan(0);
            expect(radii.every(value => value === '50%')).toBe(true);
        }
    });

    it('retains an accessible heading without a cover wordmark after failure and retries a new cover', () => {
        const { container, rerender } = render(<MessengerBrandCover headingLevel={1} />);
        expect(container.querySelector('img')).toHaveAttribute('src', MESSENGER_COVER_IMAGE);
        expect(container.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer');
        fireEvent.error(container.querySelector('img'));
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByRole('heading', { name: '메시지', level: 1 })).toHaveClass('reserve-messenger-sr-only');
        rerender(<MessengerBrandCover imageSrc="https://images.example.invalid/cover.png" headingLevel={2} />);
        expect(container.querySelector('img')).toHaveAttribute('src', 'https://images.example.invalid/cover.png');
        expect(screen.getByRole('heading', { name: '메시지', level: 2 })).toHaveClass('reserve-messenger-sr-only');
    });

    it('uses the local cover for a rejected custom source rather than displaying unsafe content', () => {
        const { container } = render(<MessengerBrandCover imageSrc="data:image/svg+xml,<svg/>" />);
        expect(container.querySelector('img')).toHaveAttribute('src', MESSENGER_COVER_IMAGE);
        expect(container.querySelector('img')).toHaveAttribute('alt', '');
        expect(container.querySelector('a, button')).toBeNull();
    });
});

describe('messenger home and stable support identity wiring', () => {
    it('keeps the animated brand colors underneath the AI button label and plain reply text', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const style = selector => {
            const rule = css.nodes.find(node => node.type === 'rule' && node.selectors.includes(selector));
            return Object.fromEntries(rule.nodes.map(({ prop, value }) => [prop, value]));
        };
        expect(style('.reserve-messenger-primary-action.reserve-messenger-ai-button')).toMatchObject({
            position: 'relative', isolation: 'isolate', overflow: 'hidden', border: '0',
        });
        expect(style('.reserve-messenger-ai')).toMatchObject({ position: 'relative', isolation: 'isolate' });
        expect(style('.reserve-messenger-ai .reserve-messenger-composer-wrap')).toMatchObject({ background: 'transparent', 'border-top': '0' });
        const mist = style('.reserve-messenger-ai-button::before');
        expect(mist).toMatchObject({ 'z-index': '-1', 'pointer-events': 'none' });
        expect(mist['background-image']).toContain('radial-gradient');
        expect(css.toString()).not.toContain('.reserve-messenger-ai-avatar::before');
        expect(style('.reserve-messenger-ai-avatar')).toMatchObject({ background: 'transparent', 'border-radius': '0' });
        expect(style('.reserve-messenger-ai-avatar .reserve-ai-mark')).toMatchObject({ width: '28px', height: '28px' });
        expect(style('.reserve-messenger-ai-question')).toMatchObject({ background: '#fff', color: '#1a1f27' });
        expect(style(":where([data-theme='dark']) .reserve-messenger-ai-question")).toMatchObject({
            background: 'var(--c-gray-200)', color: 'var(--c-text-primary)',
        });
        expect(style('.reserve-messenger-ai-answer > p')).toMatchObject({ border: '0', background: 'transparent' });
        expect(style('.reserve-messenger-primary-action:focus-visible').outline).toBe('var(--reserve-focus-ring)');
        expect(css.nodes.some(node => node.name === 'media' && node.params.includes('prefers-reduced-motion: no-preference')
            && node.toString().includes('animation: reserve-ai-mist'))).toBe(true);
        const sparkleAnimations = [];
        css.walkRules(rule => {
            if (rule.nodes.some(decl => decl.prop === 'animation' && decl.value.startsWith('reserve-ai-sparkle-'))) {
                expect(rule.parent.params).toBe('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
                sparkleAnimations.push(...rule.selectors);
            }
        });
        expect(sparkleAnimations).toEqual([
            '.reserve-messenger-ai-orb[data-assembling] > .reserve-messenger-ai-sparkle',
        ]);
        const contrast = css.nodes.find(node => node.name === 'media' && node.params === '(forced-colors: active)'
            && node.nodes.some(rule => rule.selector === '.reserve-messenger-ai-question'));
        expect(contrast.toString()).toContain('color: CanvasText');
    });
    it('uses the chosen app font and shared typography for the inquiry and shortcut group headings', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const group = css.nodes.find(node => node.type === 'rule' && node.selectors.includes('.reserve-messenger-section-label')
            && node.selectors.includes('.reserve-discovery-shortcut-group-title'));
        expect(Object.fromEntries(group.nodes.map(({ prop, value }) => [prop, value]))).toMatchObject({
            'font-family': 'var(--app-font)', 'font-size': '14px', 'font-weight': '600', 'line-height': '20px',
        });
    });
    it('derives titles from the verified room role and store snapshot', () => {
        expect(conversationTitle({ type: 'SUPPORT', counterpartName: '관리자 개인 이름' })).toBe(SUPPORT_LABEL);
        expect(conversationTitle({ type: 'STORE_CHAT', viewerRole: 'MEMBER', storeName: '한식당', counterpartName: '사장님 개인 이름' })).toBe('한식당');
        expect(conversationTitle({ type: 'STORE_CHAT', viewerRole: 'OWNER', storeName: '한식당', counterpartName: '김고객' })).toBe('김고객');
    });

    it('shows one inquiry action and the brand identity without recent conversations or automatic selection', async () => {
        const onChoose = vi.fn();
        const { container } = render(<MessengerHome onChoose={onChoose} />);
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.getByText('RESERVE 고객지원')).toBeInTheDocument();
        expect(container.querySelector('.reserve-messenger-welcome-sender img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(screen.queryByText(/최근 대화|최근 내 대화|전체 보기|가게 받은 문의|PC 알림/)).not.toBeInTheDocument();
        expect(onChoose).not.toHaveBeenCalled();
        await userEvent.setup().click(screen.getByRole('button', { name: '고객지원에 문의' }));
        expect(onChoose.mock.calls).toEqual([[{ kind: 'support' }]]);
    });

    it('uses the same support name and avatar when no conversation is loaded', () => {
        const { container } = render(<MessengerHome onChoose={vi.fn()} />);
        expect(screen.getByText('RESERVE 고객지원')).toBeInTheDocument();
        expect(container.querySelector('.reserve-messenger-welcome-sender img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
    });

    it('keeps support identity institutional and the conversation row noninteractive until selected', async () => {
        const onSelect = vi.fn();
        const { container } = render(<MessengerConversationRow row={{
            type: 'SUPPORT', counterpartName: '담당자 하늘', counterpartProfileImage: 'https://images.example.invalid/sky.png',
            lastMessagePreview: '확인 후 안내드립니다.', unread: 0,
        }} onSelect={onSelect} />);
        const row = screen.getByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ });
        expect(container.querySelector('.reserve-messenger-row-icon img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(screen.queryByText('담당자 하늘')).not.toBeInTheDocument();
        expect(within(row).queryByRole('img')).not.toBeInTheDocument();
        expect(onSelect).not.toHaveBeenCalled();
        await userEvent.setup().click(row);
        expect(onSelect).toHaveBeenCalledOnce();
    });

    it('omits the last message from the row and its accessible name without hiding the unread count', () => {
        const preview = renderHook(() => useChatFlag('preview'));
        const { container } = render(<MessengerConversationRow row={{
            type: 'SUPPORT', lastMessagePreview: '미리보기 검증', unread: 2,
        }} onSelect={vi.fn()} />);
        const row = container.querySelector('.reserve-messenger-row');
        expect(row).toHaveTextContent('미리보기 검증');
        try {
            act(() => preview.result.current[1](false));
            expect(row).not.toHaveTextContent('미리보기 검증');
            expect(row).not.toHaveAccessibleName(/미리보기 검증/);
            expect(row).toHaveTextContent('2');
        } finally { act(() => preview.result.current[1](true)); }
        expect(row).toHaveTextContent('미리보기 검증');
    });

    it('guides an unsent support conversation without inventing a message', () => {
        const { container } = render(<MessengerConversationRow row={{
            type: 'SUPPORT', counterpartName: '담당자 하늘', lastMessagePreview: null, unread: 0,
        }} onSelect={vi.fn()} />);
        expect(container.querySelector('.reserve-messenger-row-subtitle')).toBeNull();
        expect(container.querySelector('.reserve-messenger-row-preview')).toHaveTextContent('아직 메시지가 없어요.');
        expect(container.querySelector('.reserve-messenger-row-preview')).not.toHaveTextContent('궁금한 점을 남겨주세요.');
    });

    it('does not change the support name or photo when list and thread carry different personal identities', async () => {
        const user = userEvent.setup();
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', counterpartName: '목록 담당자',
            counterpartProfileImage: 'https://images.example.invalid/list.png', unread: 0,
            lastMessagePreview: '목록 메시지',
        }]));
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            counterpartName: '현재 담당자', counterpartProfileImage: 'https://images.example.invalid/thread.png',
            messages: [adminMessage(1, { content: '실제 대화 응답' })],
        });
        const { container } = renderContent();
        await screen.findByText('RESERVE 고객지원');
        expect(container.querySelector('.reserve-messenger-welcome-sender img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(screen.getAllByRole('button', { name: '고객지원에 문의' })).toHaveLength(1);
        expect(screen.queryByText('목록 메시지')).not.toBeInTheDocument();
        expect(chatService.getSupport).not.toHaveBeenCalled();
        expect(chatService.pollRoom).not.toHaveBeenCalled();
        expect(chatService.markRead).not.toHaveBeenCalled();
        expect(chatService.sendSupport).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: '대화', exact: true }));
        const row = await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ });
        expect(row.querySelector('img')).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(row.querySelector('.reserve-messenger-row-preview')).toHaveTextContent('목록 메시지');
        expect(chatService.getSupport).not.toHaveBeenCalled();
        await user.click(row);
        await screen.findByText('실제 대화 응답');
        await waitFor(() => expect(chatService.getSupport).toHaveBeenCalledTimes(1));
        expect(container.querySelector('.reserve-messenger-thread-heading strong')).toHaveTextContent('RESERVE 고객지원');
        const title = container.querySelector('#reserve-messenger-thread-title');
        expect(within(title.nextElementSibling).getByRole('img', { name: '시스템 관리자' })).toBeInTheDocument();
        expect(container.querySelector('.reserve-messenger-thread-avatar img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(screen.queryByText(/목록 담당자|현재 담당자/)).not.toBeInTheDocument();
        expect(chatService.sendSupport).not.toHaveBeenCalled();
        expect(chatService.getStore).not.toHaveBeenCalled();
    });

    it('honors a loaded null support profile instead of restoring an outdated list photo', async () => {
        const user = userEvent.setup();
        const outdatedPhoto = 'https://images.example.invalid/outdated-operator.png';
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', counterpartName: '이전 담당자',
            counterpartProfileImage: outdatedPhoto, unread: 0, lastMessagePreview: '이전 안내',
        }]));
        chatService.getSupport.mockResolvedValue({
            roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
            counterpartName: 'RESERVE 고객지원', counterpartProfileImage: null, messages: [],
        });
        useMessengerStore.getState().showConversations();
        const { container } = renderContent();
        const row = await screen.findByRole('button', { name: /RESERVE 고객지원(?! 대화 메뉴)/ });
        expect(row.querySelector('img')).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(chatService.getSupport).not.toHaveBeenCalled();
        await user.click(row);
        await screen.findByLabelText('문의 시작 안내');
        expect(chatService.getSupport).toHaveBeenCalledTimes(1);
        const heading = container.querySelector('.reserve-messenger-thread-heading');
        expect(heading.querySelector('strong')).toHaveTextContent('RESERVE 고객지원');
        expect(heading.querySelector('.reserve-messenger-thread-avatar img'))
            .toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect([...heading.querySelectorAll('img')].some(image => image.getAttribute('src') === outdatedPhoto)).toBe(false);
        expect(chatService.sendSupport).not.toHaveBeenCalled();
    });
    it('shrinks to the mobile launcher only on title exit when motion is enabled', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const keyframes = css.nodes.find(node => node.name === 'keyframes' && node.params === 'reserve-chat-out');
        const end = keyframes.nodes.find(node => node.selector === '100%');
        expect(end.nodes.find(node => node.prop === 'transform').value).toContain('var(--reserve-chat-exit-transform,');
        const rule = css.nodes.filter(node => node.name === 'media' && node.params === '(prefers-reduced-motion: no-preference)')
            .flatMap(node => node.nodes).find(node => node.selector === '.reserve-messages-route.is-closing[data-close-to-launcher]');
        expect(rule.nodes.find(node => node.prop === 'animation').value).toMatch(/^reserve-chat-out /);
        expect(rule.nodes.find(node => node.prop === '--reserve-chat-exit-transform').value).toContain('safe-area-inset-bottom');
    });

    it('closes mobile messages before entering the store and leaves modified clicks alone', async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        const storePublicId = '00000000-0000-4000-8000-000000000042';
        chatService.getStore.mockResolvedValue({ roomId: 42, type: 'STORE', storeId: 42, title: '한식당',
            storePublicId, viewerRole: 'MEMBER', canSend: true, messages: [] });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        clients.push(client);
        const Detail = () => <output>{useLocation().state?.reserveRouteMotion}</output>;
        const { container } = render(<QueryClientProvider client={client}><AntApp>
            <MemoryRouter initialEntries={['/messages?storeId=42']}><Routes>
                <Route path="/messages" element={<MessagesPage />} />
                <Route path={'/store/' + storePublicId} element={<Detail />} />
            </Routes></MemoryRouter>
        </AntApp></QueryClientProvider>);
        const link = await screen.findByRole('link', { name: '한식당' });
        expect(link).toHaveAttribute('href', '/store/' + storePublicId);
        const page = container.querySelector('.reserve-messages-route');
        expect(screen.queryByRole('button', { name: '가게 대표 사진 크게 보기' })).toBeNull();
        const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
        window.addEventListener('click', event => {
            expect(event.defaultPrevented).toBe(false);
            event.preventDefault();
        }, { once: true });
        fireEvent(link, modified);
        expect(page).not.toHaveClass('is-closing');
        Object.defineProperties(page, { clientWidth: { value: 390 }, clientHeight: { value: 780 } });
        fireEvent.click(link);
        expect(page).toHaveClass('is-closing');
        expect(page).toHaveAttribute('data-close-to-launcher');
        expect(page.style.getPropertyValue('--reserve-launcher-scale')).toBe(`${48 / 390}, ${48 / 780}`);
        const finish = target => {
            for (const type of ['animationend', 'webkitAnimationEnd']) {
                fireEvent(target, Object.assign(new Event(type, { bubbles: true }), { animationName: 'reserve-chat-out' }));
            }
        };
        finish(link);
        expect(screen.queryByText('from-right')).toBeNull();
        finish(page);
        expect(screen.getByText('from-right')).toBeInTheDocument();
    });

    it('opens the original store photo on demand and reuses its URL without another room request', async () => {
        const src = 'https://cdn.reserve.it.kr/users/7/stores/42/thumbnails/00000000-0000-4000-8000-000000000042.cover-v2.jpg';
        chatService.getStore.mockResolvedValue({ roomId: 42, type: 'STORE', storeId: 42, title: '한식당',
            storeImageUrl: src, viewerRole: 'MEMBER', canSend: true, messages: [] });
        const onFollowTitle = vi.fn();
        renderContent({ initialStoreId: 42, onFollowTitle });
        const photo = await screen.findByRole('button', { name: '가게 대표 사진 크게 보기' });
        expect(photo.querySelector('img')).toHaveAttribute('src', src + '.512');
        fireEvent.mouseOver(photo);
        expect(document.querySelector('img[src="' + src + '"]')).toBeNull();
        for (let i = 0; i < 2; i += 1) {
            fireEvent.click(photo);
            await waitFor(() => expect(document.querySelector('.ant-image-preview-img')).toHaveAttribute('src', src));
            expect(photo).toHaveAttribute('aria-expanded', 'true');
            fireEvent.keyDown(photo, { key: 'Escape' });
            expect(photo).toHaveAttribute('aria-expanded', 'false');
        }
        expect(chatService.getStore).toHaveBeenCalledTimes(1);
        expect(onFollowTitle).not.toHaveBeenCalled();
        fireEvent.error(photo.querySelector('img'));
        expect(photo.querySelector('img')).toHaveAttribute('src', src);
        fireEvent.error(photo.querySelector('img'));
        expect(screen.queryByRole('button', { name: '가게 대표 사진 크게 보기' })).toBeNull();
    });

    it('shows the store representative image in the customer row and current image in its thread', async () => {
        const listImage = 'https://images.example.invalid/store-list.jpg';
        const currentImage = 'https://images.example.invalid/store-current.jpg';
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 42, type: 'STORE', storeId: 42, storeName: '한식당', viewerRole: 'MEMBER',
            storeImageUrl: listImage, verifiedBusiness: true, unread: 0, lastMessagePreview: '예약 문의',
        }]));
        chatService.getStore.mockResolvedValue({
            roomId: 42, type: 'STORE', storeId: 42, title: '한식당', viewerRole: 'MEMBER',
            storeImageUrl: currentImage, verifiedBusiness: true, canSend: true, messages: [],
        });
        useMessengerStore.getState().showConversations();
        const { container } = renderContent();
        const row = await screen.findByRole('button', { name: /한식당(?! 대화 메뉴)/ });
        expect(row.querySelector('.reserve-messenger-row-icon img')).toHaveAttribute('src', listImage);
        await userEvent.setup().click(row);
        await waitFor(() => expect(chatService.getStore).toHaveBeenCalledWith(42));
        await waitFor(() => expect(container.querySelector('.reserve-messenger-thread-avatar img'))
            .toHaveAttribute('src', currentImage));
        const title = container.querySelector('#reserve-messenger-thread-title');
        expect(title).toHaveTextContent('한식당');
        expect(title.nextElementSibling).toBe(within(title.parentElement).getByRole('img', { name: '인증 사업자가 운영하는 가게' }));
    });

    it('shows an administrators customer room once and uses the customer profile in the row and thread', async () => {
        const user = userEvent.setup();
        const customerPhoto = 'https://images.example.invalid/han.jpg';
        useAuthStore.setState({ user: { id: 1, role: 'ADMIN', name: 'RESERVE 고객지원' }, isLoggedIn: true });
        useMessengerStore.setState({
            open: false, view: 'conversations', activeThread: false, selection: { kind: 'support' }, drafts: {},
            sessionIdentity: messengerIdentityOf(useAuthStore.getState()),
        });
        chatService.listAdminSupportInbox.mockResolvedValue(page([{
            id: 21, memberName: '한재은', memberProfileImage: customerPhoto,
            adminUnread: 0, lastMessagePreview: '감사합니다',
            memberBadges: { administrator: true, verifiedBusiness: true },
        }]));
        chatService.listConversations.mockResolvedValue(page([{
            roomId: 21, type: 'SUPPORT', viewerRole: 'MEMBER', counterpartName: SUPPORT_LABEL,
            unread: 0, lastMessagePreview: '감사합니다',
        }]));

        const { container } = renderContent();
        const customerRows = await screen.findAllByRole('button', { name: /한재은/ });
        expect(customerRows).toHaveLength(1);
        expect(customerRows[0].querySelector('img')).toHaveAttribute('src', customerPhoto);
        expect(within(customerRows[0]).getByRole('img', { name: '시스템 관리자' })).toBeInTheDocument();
        expect(within(customerRows[0]).queryByRole('img', { name: '인증 사업자' })).toBeNull();
        expect(screen.queryByRole('button', { name: /RESERVE 고객지원.*감사합니다/ })).not.toBeInTheDocument();

        await user.click(customerRows[0]);
        await waitFor(() => expect(chatService.getAdminSupportRoom).toHaveBeenCalledWith(21));
        expect(container.querySelector('.reserve-messenger-thread-heading strong')).toHaveTextContent('한재은');
        expect(container.querySelector('.reserve-messenger-thread-avatar img')).toHaveAttribute('src', customerPhoto);
    });

    it('only inserts a current admin FAQ draft on request and does not send it', async () => {
        const user = userEvent.setup();
        const answer = '가게별 예약 조건을 확인하고 신청해요.';
        const path = '/api/admin/chat/rooms/22/reply-draft';
        const originalGet = api.get.bind(api);
        const get = vi.spyOn(api, 'get').mockImplementation((url, ...args) => url === path
            ? Promise.resolve({ answer, sourceTitle: '예약 안내', sourceUrl: 'https://reserve.it.kr/#section-faq', messageId: 3 })
            : originalGet(url, ...args));
        useAuthStore.setState({ user: { id: 1, role: 'ADMIN', name: '관리자' }, isLoggedIn: true });
        useMessengerStore.setState({ view: 'conversations', activeThread: false,
            sessionIdentity: messengerIdentityOf(useAuthStore.getState()) });
        chatService.listAdminSupportInbox.mockResolvedValue(page([{ id: 22, memberName: '테스트 고객', adminUnread: 0 }]));
        chatService.getAdminSupportRoom.mockResolvedValue([{ id: 3, senderRole: 'MEMBER', content: '예약 방법이 궁금해요.' }]);
        renderContent();
        await user.click(await screen.findByRole('button', { name: /테스트 고객/ }));
        const form = await screen.findByRole('textbox', { name: '메시지 입력' });
        await user.click(await screen.findByRole('button', { name: '답변 초안' }));
        const insert = await screen.findByRole('button', { name: '초안 넣기' });
        expect(get).toHaveBeenCalledWith(path);
        expect(screen.getByRole('link', { name: '예약 안내' })).toHaveAttribute('href', 'https://reserve.it.kr/#section-faq');
        await user.type(form, '직접 작성한 답변');
        expect(insert).toBeDisabled();
        await user.clear(form);
        await user.click(insert);
        expect(form).toHaveValue(answer);
        expect(chatService.sendAdminSupportRoom).not.toHaveBeenCalled();
    });

    it.each([
        { title: '프로 사장님', pro: true, replyTo: 3 },
        { title: '무료 사장님', pro: false, replyTo: 3 },
        { title: '다른 메시지의 초안', pro: true, replyTo: 4 },
    ])('$title uses the room-scoped draft without sending', async ({ pro, replyTo }) => {
        const user = userEvent.setup();
        const path = '/api/chat/store-inbox/77/reply-draft';
        const sourceUrl = '/business?tab=chat-intro&chatIntroStore=31';
        const answer = '건물 뒤 주차장을 이용해주세요.';
        const originalGet = api.get.bind(api);
        const get = vi.spyOn(api, 'get').mockImplementation((url, ...args) => {
            if (url === '/api/member/plan') return Promise.resolve({ business: true, pro, storeLimit: 5 });
            if (url === path) return Promise.resolve({ answer, sourceTitle: '주차 되나요?', sourceUrl, messageId: replyTo });
            return originalGet(url, ...args);
        });
        useAuthStore.setState({ user: { id: 8, role: 'BUSINESS', name: '사장님' }, isLoggedIn: true });
        useMessengerStore.setState({ view: 'conversations',
            sessionIdentity: messengerIdentityOf(useAuthStore.getState()) });
        chatService.listStoreInbox.mockResolvedValue(page([{ roomId: 77, type: 'STORE', storeId: 31, storeName: '가게',
            counterpartName: '합성 고객', viewerRole: 'OWNER', unread: 1 }]));
        chatService.getStoreInboxRoom.mockResolvedValue({ roomId: 77, type: 'STORE', storeId: 31, title: '합성 고객',
            viewerRole: 'OWNER', canSend: true, messages: [{ id: 3, senderRole: 'MEMBER', content: '주차 되나요?' }] });

        renderContent();
        await user.click(await screen.findByRole('button', { name: /합성 고객/ }));
        const form = await screen.findByRole('textbox', { name: '메시지 입력' });
        await waitFor(() => expect(get).toHaveBeenCalledWith('/api/member/plan', expect.any(Object)));
        if (pro) {
            await user.click(await screen.findByRole('button', { name: '답변 초안' }));
            expect(get).toHaveBeenCalledWith(path);
            if (replyTo === 3) {
                const panel = (await screen.findByRole('button', { name: '초안 넣기' })).closest('.reserve-support-draft');
                expect(within(panel).getByRole('link', { name: '주차 되나요?' })).toHaveAttribute('href', sourceUrl);
                await user.click(within(panel).getByRole('button', { name: '초안 넣기' }));
                expect(form).toHaveValue(answer);
            } else {
                expect(await screen.findByText('직접 확인이 필요한 문의예요.')).toBeInTheDocument();
                expect(form).toHaveValue('');
            }
        } else {
            expect(screen.queryByRole('button', { name: '답변 초안' })).not.toBeInTheDocument();
            await user.type(form, '직접 작성한 답변');
            expect(form).toHaveValue('직접 작성한 답변');
        }
        expect(chatService.sendStoreInbox).not.toHaveBeenCalled();
    });
});

describe('institutional admin sender groups and literal message text', () => {
    it('shows the brand name and avatar only once per consecutive support group', () => {
        const { container } = render(<ChatBubbleList mine="MEMBER" messages={[adminMessage(1), adminMessage(2)]} />);
        expect(container.querySelectorAll('.reserve-chat-sender-name')).toHaveLength(1);
        expect(screen.getByRole('img', { name: '시스템 관리자' })).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-chat-sender-avatar-slot img')).toHaveLength(1);
        expect(container.querySelectorAll('.reserve-chat-sender-avatar-slot')).toHaveLength(2);
        expect(screen.getByText('안내 2').closest('.reserve-chat-bubble-group').parentElement).toHaveStyle({ marginTop: '2px' });
    });

    it.each([
        { senderName: '상담원 솔' },
        { senderProfileImage: 'https://images.example.invalid/changed.png' },
        { senderName: '상담원 솔', senderProfileImage: 'https://images.example.invalid/sol.png' },
    ])('does not reveal an administrator when the hidden personal identity changes: %j', changes => {
        const { container } = render(<ChatBubbleList mine="MEMBER" messages={[adminMessage(1), adminMessage(2, changes)]} />);
        const names = container.querySelectorAll('.reserve-chat-sender-name');
        expect([...names].map(name => name.textContent)).toEqual(['RESERVE 고객지원']);
        const images = container.querySelectorAll('.reserve-chat-sender-avatar-slot img');
        expect(images).toHaveLength(1);
        expect(images[0]).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
        expect(screen.getByText('안내 2').closest('.reserve-chat-bubble-group').parentElement).toHaveStyle({ marginTop: '2px' });
    });

    it('starts a new group after a long gap without inventing a missing admin identity', () => {
        const { container } = render(<ChatBubbleList mine="MEMBER" messages={[
            adminMessage(1, { senderName: null, senderProfileImage: null }),
            adminMessage(2, { senderName: null, senderProfileImage: null, createdAt: '2026-09-14T12:06:00Z' }),
        ]} />);
        expect(screen.getAllByText('RESERVE 고객지원')).toHaveLength(2);
        expect([...container.querySelectorAll('.reserve-chat-sender-avatar-slot img')].map(image => image.getAttribute('src')))
            .toEqual([MESSENGER_BRAND_AVATAR, MESSENGER_BRAND_AVATAR]);
    });

    it('does not display incoming admin identity beside the administrators own bubbles', () => {
        const { container } = render(<ChatBubbleList mine="ADMIN" messages={[adminMessage(1)]} />);
        expect(screen.getByText('안내 1')).toBeInTheDocument();
        expect(container.querySelector('.reserve-chat-sender-name, .reserve-chat-sender-avatar-slot')).toBeNull();
    });

    it('renders message HTML literally and does not expose sender names or inject markup', () => {
        const content = '<img src=x onerror="alert(1)"><script>alert(2)</script>\n문의 원문';
        const senderName = '<b>관리자</b>';
        const { container } = render(<ChatBubbleList mine="MEMBER" messages={[adminMessage(1, { content, senderName, senderProfileImage: null })]} />);
        expect(screen.getByText(content, { exact: true, normalizer: value => value })).toBeInTheDocument();
        expect(screen.queryByText(senderName, { exact: true })).not.toBeInTheDocument();
        expect(screen.getByText('RESERVE 고객지원')).toBeInTheDocument();
        expect(container.querySelector('script, img[src="x"], .reserve-chat-sender-name b')).toBeNull();
        expect(container.querySelectorAll('img')).toHaveLength(1);
        expect(container.querySelector('img')).toHaveAttribute('src', MESSENGER_BRAND_AVATAR);
    });
});

describe('messenger footer hover source contract', () => {
    it('keeps navigation hover neutral while reserving primary for the active tab', () => {
        // CSS 계약만 확인하며 실제 호버·픽셀 측정은 브라우저 검증과 구분한다.
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const declarations = selector => {
            const result = {};
            css.walkRules(rule => {
                if (!rule.selectors.includes(selector)) return;
                rule.walkDecls(declaration => { result[declaration.prop] = declaration.value; });
            });
            return result;
        };
        expect(declarations('.reserve-messenger-footer-tab:hover').background).toBe('transparent');
        expect(declarations('.reserve-messenger-footer-tab:hover:not(.is-active) .reserve-messenger-footer-icon').color)
            .toBe('var(--c-text-secondary, #4e5968)');
        expect(declarations('.reserve-messenger-footer-tab.is-active').color).toBe('var(--c-primary, #3182f6)');
    });
});

describe('messenger list heading', () => {
    it('uses an explicit native refresh action and prevents duplicate clicks while refreshing', async () => {
        const onRefresh = vi.fn();
        const { rerender } = render(<MessengerListHeading headingLevel={1} onRefresh={onRefresh} />);
        expect(screen.getByRole('heading', { name: '대화', level: 1 })).toBeInTheDocument();
        const refresh = screen.getByRole('button', { name: '대화 목록 새로고침' });
        expect(refresh).toHaveAttribute('type', 'button');
        const arrow = refresh.querySelector('.anticon-sync');
        expect(arrow).toBeInTheDocument();
        expect(onRefresh).not.toHaveBeenCalled();
        await userEvent.setup().click(refresh);
        expect(onRefresh).toHaveBeenCalledTimes(1);
        rerender(<MessengerListHeading headingLevel={1} onRefresh={onRefresh} refreshing />);
        expect(refresh).toHaveClass('is-refreshing');
        expect(refresh.querySelector('.anticon-sync')).toBe(arrow);
        expect(refresh.querySelector('.anticon-loading')).not.toBeInTheDocument();
        expect(refresh).toHaveAttribute('aria-disabled', 'true');
        expect(refresh).not.toBeDisabled();
        expect(refresh).toHaveFocus();
        expect(refresh).toHaveAttribute('aria-busy', 'true');
        await userEvent.setup().click(refresh);
        await userEvent.setup().keyboard('{Enter}');
        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveFocus();
    });

    it('shares a centered 72px header and 44px action geometry with the shell close button', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const rulesFor = selector => {
            const result = {};
            css.walkRules(rule => {
                if (rule.parent.type === 'atrule' || !rule.selectors.includes(selector)) return;
                rule.walkDecls(decl => { result[decl.prop] = decl.value; });
            });
            return result;
        };
        expect(rulesFor('.reserve-messenger-list-heading')).toMatchObject({
            height: 'var(--reserve-messenger-heading-height, 72px)', 'align-items': 'center', 'flex-shrink': '0',
            padding: '12px 16px 12px 20px', 'border-bottom': '1px solid var(--c-border-light, #f2f4f6)',
        });
        expect(rulesFor('.reserve-messenger-settings-heading')).toMatchObject({
            height: 'var(--reserve-messenger-heading-height, 72px)', 'align-items': 'center', 'flex-shrink': '0',
            padding: '12px 16px 12px 20px', 'border-bottom': '1px solid var(--c-border-light, #f2f4f6)',
        });
        expect(rulesFor('.reserve-messenger-list-scroll').padding).toBe('0 0 16px');
        expect(rulesFor('.reserve-messenger-list-refresh')).toMatchObject({ width: '44px', height: '44px', padding: '0' });
        const hoverSelector = ".reserve-messenger-list-refresh:hover:not([aria-disabled='true'])";
        expect(rulesFor(hoverSelector)).toEqual({});
        css.walkRules(rule => {
            if (rule.selectors.includes(hoverSelector)) {
                expect(rule.parent.params).toBe('(hover: hover) and (pointer: fine)');
            }
        });
        expect(rulesFor('.reserve-messenger-list-refresh:focus-visible').outline).toBe('var(--reserve-focus-ring)');
        expect(rulesFor(".reserve-messenger-list-refresh[aria-pressed='true']")).toEqual({});
        expect(rulesFor('.reserve-messenger-shell-close')).toMatchObject({
            top: 'calc((var(--reserve-messenger-heading-height, 72px) - 44px) / 2)', width: '44px', height: '44px',
            'font-size': '18px',
        });
        expect(rulesFor('.reserve-messenger-brand-cover h1')).toEqual({});
        expect(rulesFor('.reserve-messenger-brand-cover h2')).toEqual({});
    });
});

describe('live AI conversation presentation', () => {
    const question = { id: 'recent', question: '가게를 찾아주세요' };
    function renderAssistant(initial) {
        const state = createStore(() => ({ turns: [question], draft: '', effort: 'medium', ...initial }));
        const conversation = {
            state, open: vi.fn(), ask: vi.fn(), restart: vi.fn(), cancel: vi.fn(), selectStore: vi.fn(),
            setDraft: vi.fn(), setEffort: vi.fn(), loadOlder: vi.fn(() => state.setState({ loadingOlder: true })),
        };
        vi.spyOn(localAi, 'getLocalAiConversation').mockReturnValue(conversation);
        render(<AntApp><MemoryRouter><LocalAiAssistant headingLevel={2} memberId={71} canSend onBack={vi.fn()} /></MemoryRouter></AntApp>);
        return { ...conversation, update: fields => act(() => state.setState(fields)) };
    }
    it('tints the AI conversation and restores the default background without clearing the draft', () => {
        const picker = renderHook(() => useChatBackground());
        const previous = picker.result.current.background;
        try {
            renderAssistant({ draft: '작성 중' });
            const root = document.querySelector('.reserve-messenger-ai');
            act(() => picker.result.current.setBackground('mint'));
            expect(root.style.backgroundColor).toContain('color-mix');
            act(() => picker.result.current.setBackground('default'));
            expect(root.style.backgroundColor).toBe('');
            expect(screen.getByDisplayValue('작성 중')).toBeInTheDocument();
        } finally {
            act(() => picker.result.current.setBackground(previous));
        }
    });
    it('changes text size and disables progress motion while still showing the current tool and answer', () => {
        const motion = renderHook(() => useChatFlag('progress'));
        const font = renderHook(() => useChatFont());
        try {
            act(() => { motion.result.current[1](false); font.result.current.setSize('largest'); });
            const conversation = renderAssistant({ pendingId: question.id });
            expect(document.querySelector('.reserve-messenger-ai')).toHaveAttribute('data-chat-font', 'largest');
            const visible = document.querySelector('.reserve-messenger-ai-progress');
            expect(visible).toHaveAttribute('data-still');
            visible.animate = vi.fn();
            const initial = visible.textContent;
            conversation.update({ phase: 'search_available_stores' });
            expect(visible.textContent).not.toBe(initial);
            expect(visible.animate).not.toHaveBeenCalled();
            conversation.update({ pendingId: null, turns: [{ ...question, stopped: true, partialText: '현재 답변' }] });
            expect(screen.getByText('현재 답변')).toBeInTheDocument();
        } finally {
            act(() => { motion.result.current[1](true); font.result.current.setSize('default'); });
        }
    });
    it('moves only changed progress text upward in 160ms and releases the answer without waiting for that motion', () => {
        const conversation = renderAssistant({ pendingId: question.id });
        const visible = document.querySelector('.reserve-messenger-ai-progress');
        visible.animate = vi.fn(() => ({ cancel: vi.fn() }));
        conversation.update({ phase: 'search_available_stores' });
        expect(visible.animate).toHaveBeenCalledExactlyOnceWith([
            { opacity: 0.5, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'translateY(0)' },
        ], expect.objectContaining({ duration: 160 }));
        conversation.update({ pendingId: null, turns: [{ ...question, stopped: true, partialText: '지금까지 받은 답변' }] });
        expect(screen.getByText('지금까지 받은 답변')).toBeInTheDocument();
        expect(visible).not.toBeInTheDocument();
    });
    it.each([
        ['내 대기 순서가 궁금해', '대기 관련 질문을 살펴보고 있어요'],
        ['내 예약을 보여줘', '내 예약에 관한 질문을 읽고 있어요'],
        ['내 채팅 설정 알려줘', '어떤 설정인지 살펴보고 있어요'],
        ['안 읽은 메시지 있어?', '어떤 대화를 찾으시는지 살펴보고 있어요'],
        ['안녕하세요', '질문을 확인하고 있어요'],
    ])('gives a topic-specific introduction for %s without claiming a tool already ran', (text, label) => {
        renderAssistant({ turns: [{ ...question, question: text }], pendingId: question.id });
        const status = screen.getByRole('status', { name: label });
        expect(status.querySelector('.reserve-messenger-ai-progress')).toHaveTextContent(label);
        expect(status.querySelector('.reserve-rolling-field-value')).toBeNull();
    });
    it('changes topic copy silently and holds each server-reported lookup until the first text arrives', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const conversation = renderAssistant({ pendingId: question.id });
            const status = screen.getByRole('status', { name: '어떤 가게를 찾으시는지 살펴보고 있어요' });
            const visible = status.querySelector('.reserve-messenger-ai-progress');
            const advance = ms => act(() => vi.advanceTimersByTime(ms));
            expect(visible).toHaveTextContent('어떤 가게를 찾으시는지 살펴보고 있어요');
            advance(3200);
            expect(visible).toHaveTextContent('가게를 고를 조건을 정리하고 있어요');
            expect(visible.closest('[aria-hidden="true"]')).toBeTruthy();
            expect(status).toHaveAccessibleName('어떤 가게를 찾으시는지 살펴보고 있어요');
            advance(3200);
            expect(visible).toHaveTextContent('어떤 가게를 찾으시는지 살펴보고 있어요');
            conversation.update({ phase: 'search_available_stores' });
            advance(6400);
            expect(visible).toHaveTextContent('예약 가능한 가게를 찾고 있어요');
            conversation.update({ phase: 'get_store_availability' });
            expect(status).toHaveAccessibleName('예약 가능한 시간을 확인하고 있어요');
            expect(visible).toHaveTextContent('예약 가능한 시간을 확인하고 있어요');
            conversation.update({ turns: [{ ...question, partialText: '오후' }], phase: null });
            advance(6400);
            expect(status).toHaveAccessibleName('답변을 작성하고 있어요');
            expect(screen.queryByText('오후')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });
    it('names the actual tool and reveals received text when stopped', () => {
        const conversation = renderAssistant({ pendingId: question.id });
        expect(screen.getByRole('status', { name: '어떤 가게를 찾으시는지 살펴보고 있어요' })).toBeInTheDocument();
        for (const [phase, name] of Object.entries({
            search_stores: '가게를 찾고 있어요', search_public_posts: '공개 게시물을 찾고 있어요',
            get_store_details: '가게 정보를 확인하고 있어요', get_store_availability: '예약 가능한 시간을 확인하고 있어요',
            list_my_reservations: '내 최근 예약을 확인하고 있어요', search_help: '도움말을 찾고 있어요',
        })) {
            conversation.update({ phase });
            expect(screen.getByRole('status', { name })).toBeInTheDocument();
        }
        const turn = { ...question, partialText: '찾은 가게' };
        conversation.update({ phase: null, turns: [turn] });
        const status = screen.getByRole('status', { name: '답변을 작성하고 있어요' });
        const mark = status.querySelector('.reserve-messenger-ai-orb');
        expect(screen.queryByText(turn.partialText)).toBeNull();
        conversation.update({ turns: [{ ...turn, partialText: '찾은 가게는 두 곳이에요.' }] });
        expect(screen.queryByText('찾은 가게는 두 곳이에요.')).toBeNull();
        expect(status.querySelector('.reserve-messenger-ai-orb')).toBe(mark);
        conversation.update({ pendingId: null, turns: [{ ...turn, stopped: true, partialText: '찾은 가게는 두 곳이에요.' }] });
        const group = screen.getByRole('group', { name: 'AI 도우미 답변' });
        expect(within(group).getByText('찾은 가게는 두 곳이에요.')).toBeInTheDocument();
        expect(mark).not.toHaveAttribute('data-assembling');
        expect(within(group).getByText('답변을 중지했어요.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '답변 이어서 받기' }));
        expect(conversation.restart).toHaveBeenCalledOnce();
        expect(conversation.ask).not.toHaveBeenCalled();
    });
    it('keeps one particle layer through writing and assembles it once when a reply completes', async () => {
        vi.stubGlobal('CanvasRenderingContext2D', function CanvasContext() {});
        try {
            const conversation = renderAssistant({ pendingId: question.id });
            const mark = screen.getByRole('status', { name: '어떤 가게를 찾으시는지 살펴보고 있어요' }).querySelector('.reserve-messenger-ai-orb');
            await waitFor(() => expect(mark.querySelector('canvas')).toBeInTheDocument());
            const canvas = mark.querySelector('canvas');
            const frame = orbFrame.mock.lastCall[0];
            const distanceToTip = dot => Math.hypot(dot.x - 10 * 20 / 24, dot.y - 4.5 * 20 / 24);
            const moving = frame(20, 4).dots[0];
            expect(distanceToTip(moving)).toBeGreaterThan(0.5);
            expect(frame(20, 5).dots[0]).not.toEqual(moving);
            expect(mark.querySelector('.reserve-messenger-ai-sparkle')).toBeNull();
            conversation.update({ phase: 'search_stores' });
            conversation.update({ turns: [{ ...question, partialText: '가게를 찾았어요' }] });
            expect(screen.getByRole('status', { name: '가게를 찾고 있어요' }).querySelector('canvas')).toBe(canvas);
            expect(screen.queryByText('가게를 찾았어요')).toBeNull();
            expect(mark).not.toHaveAttribute('data-assembling');

            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
            conversation.update({ pendingId: null, arrivedId: question.id, turns: [{ ...question, answer: { message: '가게를 찾았어요.' } }] });
            expect(mark).toHaveAttribute('data-assembling', 'true');
            expect(mark.querySelector('canvas')).toBe(canvas);
            expect(screen.queryByText('가게를 찾았어요.')).toBeNull();
            const startingDistance = distanceToTip(frame(20, 6).dots[0]);
            act(() => vi.advanceTimersByTime(190));
            expect(distanceToTip(frame(20, 7).dots[0])).toBeLessThan(startingDistance / 2);
            act(() => vi.advanceTimersByTime(190));
            expect(mark.querySelector('canvas')).toBeNull();
            expect(mark.querySelector('.reserve-messenger-ai-sparkle')).toBeInTheDocument();
            expect(screen.getByText('가게를 찾았어요.')).toBeInTheDocument();
            conversation.update({ draft: '다음 질문' });
            expect(mark).not.toHaveAttribute('data-assembling');
        } finally {
            vi.useRealTimers();
            vi.unstubAllGlobals();
        }
    });
    it('preserves the reading position when an upward scroll prepends older turns', () => {
        const conversation = renderAssistant({ hasOlder: true });
        const first = screen.getByText(question.question).closest('.reserve-messenger-ai-turn');
        const feed = first.closest('.reserve-messenger-thread-body');
        let contentOffset = 50;
        vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => ({ top: contentOffset - feed.scrollTop }));
        feed.scrollTop = 86;
        fireEvent.scroll(feed);
        feed.scrollTop = 12;
        fireEvent.scroll(feed);
        expect(conversation.loadOlder).toHaveBeenCalledOnce();
        expect(screen.getByRole('button', { name: '이전 대화 더 보기' })).toBeDisabled();
        contentOffset += 180;
        conversation.update({ turns: [{ id: 'older', question: '예전 질문' }, question], hasOlder: false, loadingOlder: false });
        expect(feed.scrollTop).toBe(192);
        expect(screen.getByText('예전 질문')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '이전 대화 더 보기' })).not.toBeInTheDocument();
    });
    it('returns keyboard focus to the reading position when the last history page removes the button', async () => {
        const conversation = renderAssistant({ hasOlder: true });
        const pager = screen.getByRole('button', { name: '이전 대화 더 보기' });
        const first = screen.getByText(question.question).closest('.reserve-messenger-ai-turn');
        pager.focus();
        await userEvent.setup().keyboard('{Enter}');
        expect(conversation.loadOlder).toHaveBeenCalledOnce();
        conversation.update({ hasOlder: false, loadingOlder: false, turns: [{ id: 'old', question: '앞쪽 질문' }, question] });
        expect(first).toHaveFocus();
    });
    it('remembers a public store only on ordinary same-tab navigation', () => {
        const store = { publicId: '663c0bf6-e4f5-4323-8568-fa3712d67ac6', name: '예시 가게' };
        const conversation = renderAssistant({ turns: [{ ...question, answer: { stores: [store] } }] });
        const link = screen.getByRole('link', { name: store.name });
        expect(link).toHaveAttribute('href', '/store/' + store.publicId);
        document.addEventListener('click', event => event.preventDefault(), { once: true });
        fireEvent.click(link, { ctrlKey: true });
        expect(conversation.selectStore).not.toHaveBeenCalled();
        fireEvent.click(link);
        expect(conversation.selectStore).toHaveBeenCalledExactlyOnceWith(store);
    });
});

describe('shared composer source contract', () => {
    it('places tools below the input with a fixed touch target and a mobile-safe font', () => {
        const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
        const declarations = (selector, mobile = false) => {
            const result = {};
            css.walkRules(rule => {
                const isMobile = rule.parent.type === 'atrule' && rule.parent.params === '(max-width: 767.98px)';
                if (!rule.selectors.includes(selector) || isMobile !== mobile) return;
                rule.walkDecls(decl => { result[decl.prop] = decl.value; });
            });
            return result;
        };
        expect(declarations('.reserve-messenger-composer')).toMatchObject({ 'min-height': '104px', padding: '8px', 'flex-direction': 'column', 'align-items': 'stretch' });
        expect(declarations('.reserve-messenger-composer :is(textarea, .reserve-chat-composer-text-skeleton)')).toMatchObject({
            height: '56px', padding: '8px 10px', 'line-height': '24px',
        });
        expect(declarations('.reserve-chat-send')).toMatchObject({ width: '44px', height: '44px', 'border-radius': '10px' });
        expect(declarations('.reserve-messenger-send')).toMatchObject({ flex: '0 0 44px', width: '44px', height: '44px' });
        expect(declarations('.reserve-messenger-composer textarea', true)['font-size']).toBe('16px');
    });
});
