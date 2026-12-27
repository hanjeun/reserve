import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import MessengerFooter from './MessengerFooter';
import MessengerSettings from './MessengerSettings';
import MessengerHome from './MessengerHome';
import { MESSENGER_COVER_IMAGE } from './messengerImages';
import Avatar from '../common/Avatar';

describe('MessengerHome headings', () => {
    it('keeps the support entry without a separate store inquiry action', () => {
        const onChoose = vi.fn();
        render(<MessengerHome onChoose={onChoose} />);
        expect(screen.queryByRole('button', { name: '가게에 문의' })).not.toBeInTheDocument();
        expect(onChoose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '고객지원에 문의' }));
        expect(onChoose).toHaveBeenCalledWith({ kind: 'support' });
    });

    it.each([1, 2])('keeps one accessible heading at level %s without a visible cover wordmark', headingLevel => {
        const onChoose = vi.fn();
        const { container } = render(<MessengerHome onChoose={onChoose} headingLevel={headingLevel} />);
        expect(container.querySelector('.reserve-messenger-cover-image')).toHaveAttribute('src', MESSENGER_COVER_IMAGE);
        expect(screen.getByRole('heading', { name: '메시지', level: headingLevel })).toHaveClass('reserve-messenger-sr-only');
        expect(screen.queryByRole('heading', { name: 'RESERVE' })).not.toBeInTheDocument();
        expect(screen.getAllByRole('heading')).toHaveLength(1);
        expect(screen.queryByText('최근 대화')).not.toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(onChoose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '고객지원에 문의' }));
        expect(onChoose).toHaveBeenCalledExactlyOnceWith({ kind: 'support' });
    });
});

describe('MessengerFooter', () => {
    it.each(['home', 'conversations', 'settings'])('marks only %s as the current native navigation button', view => {
        const { container } = render(<MessengerFooter view={view} onChange={vi.fn()} />);
        const navigation = screen.getByRole('navigation', { name: '메신저 화면' });
        expect(within(navigation).getAllByRole('button')).toHaveLength(3);
        const active = container.querySelector('[aria-current="page"]');
        expect(active).toHaveClass('reserve-messenger-footer-tab', 'is-active');
        expect(active).toHaveAccessibleName({ home: '홈', conversations: '대화', settings: '설정' }[view]);
        expect(active.tagName).toBe('BUTTON');
        expect(active).toHaveAttribute('type', 'button');
        expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
        expect(container.querySelector('.reserve-messenger-footer-badge')).toBeNull();
    });

    it('changes views only when a native button is activated', () => {
        const onChange = vi.fn();
        render(<MessengerFooter view="home" onChange={onChange} />);
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '대화' }));
        fireEvent.click(screen.getByRole('button', { name: '설정' }));
        fireEvent.click(screen.getByRole('button', { name: '홈' }));
        expect(onChange.mock.calls).toEqual([['conversations'], ['settings'], ['home']]);
    });

    it('supports keyboard activation through the native controls', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<MessengerFooter view="home" onChange={onChange} />);
        await user.tab();
        await user.tab();
        expect(screen.getByRole('button', { name: '대화' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(onChange).toHaveBeenCalledWith('conversations');
    });

    it('shows an actual unread count only beside conversations', () => {
        render(<MessengerFooter view="home" onChange={vi.fn()} unread={7} />);
        const conversations = screen.getByRole('button', { name: '대화' });
        expect(within(conversations).getByLabelText('읽지 않은 메시지 7개')).toHaveTextContent('7');
        expect(conversations).toHaveAccessibleDescription('읽지 않은 메시지 7개');
        expect(screen.getByRole('button', { name: '홈' })).not.toHaveAttribute('aria-describedby');
        expect(screen.getByRole('button', { name: '설정' })).not.toHaveAttribute('aria-describedby');
    });

    it('caps the visual badge without losing its actual accessible count', () => {
        render(<MessengerFooter view="conversations" onChange={vi.fn()} unread={120} />);
        expect(screen.getByLabelText('읽지 않은 메시지 120개')).toHaveTextContent('99+');
        expect(screen.getByRole('button', { name: '대화' })).toHaveAccessibleDescription('읽지 않은 메시지 120개');
    });

    it.each([0, -3, Number.NaN, Number.POSITIVE_INFINITY])('does not fabricate an unread badge from %s', unread => {
        const { container } = render(<MessengerFooter view="home" onChange={vi.fn()} unread={unread} />);
        expect(container.querySelector('.reserve-messenger-footer-badge')).toBeNull();
    });
});

describe('MessengerSettings', () => {
    const renderSettings = props => render(<MemoryRouter><MessengerSettings {...props} /></MemoryRouter>);

    it('exposes the available assistant processor and a per-account context choice in settings', async () => {
        const user = { id: 472, role: 'ADMIN' };
        const key = 'reserve:local-ai-context:472';
        localStorage.removeItem(key);
        const { rerender } = renderSettings({ user, showAiPreferences: true, aiProviderName: '테스트 업체', aiCredits: { fiveHoursUsed: 1.25, fiveHoursLimit: 60, weekUsed: 2.75, weekLimit: 300 },
            aiCacheUsage: { measuredResponses: 1, unreportedResponses: 0, measuredInputTokens: 1000, readTokens: 70, writtenTokens: 24 } });
        expect(screen.getByText(/최근 5시간 · 58.75 \/ 60 남음/)).toBeInTheDocument();
        expect(screen.getByText(/최근 7일 · 297.25 \/ 300 남음/)).toBeInTheDocument();
        const select = screen.getByRole('combobox', { name: '대화 기억 범위' });
        expect(select.closest('.ant-select')).toHaveClass('reserve-form-select', 'ant-select-filled');
        expect(screen.getByText('균형')).toBeInTheDocument();
        expect(select).toHaveAccessibleDescription(/최근 8개 문답/);
        const hint = document.getElementById(select.getAttribute('aria-describedby'));
        const animateHint = vi.fn(() => ({ cancel: vi.fn() }));
        hint.animate = animateHint;
        fireEvent.keyDown(select, { key: 'ArrowDown', keyCode: 40, which: 40 });
        fireEvent.keyDown(select, { key: 'ArrowDown', keyCode: 40, which: 40 });
        fireEvent.keyDown(select, { key: 'ArrowDown', keyCode: 40, which: 40 });
        fireEvent.keyDown(select, { key: 'Enter', keyCode: 13, which: 13 });
        await waitFor(() => expect(localStorage.getItem(key)).toBe('false'));
        expect(select).toHaveAccessibleDescription('지금 질문만 테스트 업체로 보내요.');
        expect(animateHint).toHaveBeenCalledTimes(1);
        const cache = screen.getByRole('button', { name: '캐시 사용량' });
        const body = document.getElementById(cache.getAttribute('aria-controls'));
        expect(cache).toHaveAttribute('aria-expanded', 'false');
        expect(cache.querySelector('.reserve-disclosure-chevron')).toBeInTheDocument();
        expect(body).toHaveAttribute('hidden');
        fireEvent.click(cache);
        expect(cache).toHaveAttribute('aria-expanded', 'true');
        expect(body).toHaveClass('reserve-collapse-motion');
        const text = within(body).getByText('읽기 70/1,000토큰 (7%) · 보고된 쓰기 24토큰');
        fireEvent.click(cache);
        expect(body).toHaveAttribute('data-closing');
        expect(body).toHaveAttribute('inert');
        expect(text).toBeInTheDocument();
        fireEvent.click(cache);
        expect(body).not.toHaveAttribute('inert');
        expect(body).toContainElement(text);
        fireEvent.click(cache);
        await waitFor(() => expect(body).toHaveAttribute('hidden'));
        expect(text).not.toBeInTheDocument();
        rerender(<MemoryRouter><MessengerSettings user={user} showAiPreferences
            aiCacheUsage={{ measuredResponses: 0, unreportedResponses: 1, measuredInputTokens: 0, readTokens: 0, writtenTokens: 0 }} /></MemoryRouter>);
        fireEvent.click(screen.getByRole('button', { name: '캐시 사용량' }));
        expect(screen.getByText('읽기 수치 미보고 · 보고된 쓰기 0토큰')).toBeInTheDocument();
        rerender(<MemoryRouter><MessengerSettings user={user} showAiPreferences
            aiCacheUsage={{ measuredResponses: 0, unreportedResponses: 0, measuredInputTokens: 0, readTokens: 0, writtenTokens: null }} /></MemoryRouter>);
        expect(screen.queryByText('캐시 사용량')).not.toBeInTheDocument();
        rerender(<MemoryRouter><MessengerSettings user={{ id: 473 }} /></MemoryRouter>);
        expect(screen.queryByRole('combobox', { name: '대화 기억 범위' })).not.toBeInTheDocument();
        localStorage.removeItem(key);
    });

    it('reuses the account Avatar renderer instead of a separately cropped settings image', () => {
        const source = 'https://example.test/account-photo.png';
        const { container } = render(<MemoryRouter>
            <MessengerSettings user={{ id: 1, profileImageUrl: source }} />
            <div data-testid="account-avatar"><Avatar src={source} size={64} draggable={false} referrerPolicy="no-referrer" /></div>
        </MemoryRouter>);
        const settingsAvatar = container.querySelector('.reserve-messenger-settings-avatar').firstElementChild;
        expect(settingsAvatar.outerHTML).toBe(screen.getByTestId('account-avatar').firstElementChild.outerHTML);
        expect(settingsAvatar.querySelector('img')).toHaveStyle({ objectFit: 'cover', position: 'absolute', inset: '0' });
    });

    it('shows only provided identity and links to the existing account page', () => {
        const { container } = renderSettings({ user: { name: '김회원', email: 'member@example.com' } });
        expect(screen.getByRole('heading', { name: '설정', level: 2 })).toBeInTheDocument();
        expect(screen.getByText('김회원')).toBeInTheDocument();
        expect(screen.getByText('member@example.com')).toBeInTheDocument();
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
        expect(avatar).not.toHaveTextContent('김');
        expect(screen.getByRole('link', { name: '내 정보 관리' })).toHaveAttribute('href', '/my-page');
        expect(screen.getByRole('region', { name: '대화 환경' })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: '내 말풍선 색' })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: '대화 배경색' })).toHaveAttribute('inputmode', 'none');
        expect(container.querySelector('.reserve-messenger-settings-note')).toBeNull();
    });

    it('uses a neutral fallback icon without invented identity or unsupported toggles', () => {
        const { container } = renderSettings({ user: null, notificationControl: null });
        expect(container.querySelector('.anticon-user')).toBeInTheDocument();
        expect(container.querySelector('.reserve-messenger-settings-email')).toBeNull();
        expect(screen.queryByText('PC 세션 알림은 PC 브라우저에서 설정할 수 있어요.')).not.toBeInTheDocument();
        expect(screen.getByRole('region', { name: '대화 환경' })).toBeInTheDocument();
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('places the supplied notification control in notifications without triggering it', () => {
        const onEnable = vi.fn();
        renderSettings({ notificationControl: <button onClick={onEnable}>PC 알림 켜기</button> });
        const notifications = screen.getByRole('region', { name: '알림' });
        expect(within(notifications).getByRole('button', { name: 'PC 알림 켜기' })).toBeInTheDocument();
        expect(screen.queryByText('PC 세션 알림은 PC 브라우저에서 설정할 수 있어요.')).not.toBeInTheDocument();
        expect(onEnable).not.toHaveBeenCalled();
        fireEvent.click(within(notifications).getByRole('button', { name: 'PC 알림 켜기' }));
        expect(onEnable).toHaveBeenCalledOnce();
    });

    it('respects the page heading level for supplied controls without displaying redundant explanations', () => {
        renderSettings({ headingLevel: 1, notificationControl: <button type="button">PC 알림 켜기</button> });
        expect(screen.getByRole('heading', { name: '설정', level: 1 })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: '대화 환경', level: 2 })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: '알림', level: 2 })).toBeInTheDocument();
        expect(within(screen.getByRole('region', { name: '알림' })).getByRole('button', { name: 'PC 알림 켜기' })).toBeInTheDocument();
        expect(screen.queryByText(/대화 초안은 이번 세션/)).not.toBeInTheDocument();
        expect(screen.queryByText(/PC 세션 알림은 PC 브라우저/)).not.toBeInTheDocument();
    });

    it('groups chat, assistant, notification and privacy preferences with independent local switches', async () => {
        const onEnable = vi.fn();
        const user = { id: 484, role: 'ADMIN' };
        const { rerender } = renderSettings({ user, showAiPreferences: true, notificationControl: <button onClick={onEnable}>PC 알림 켜기</button> });
        expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
            .toEqual(['대화 환경', 'AI 도우미', '알림', '개인정보']);
        expect(screen.getByRole('combobox', { name: '글자 크기' })).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: '답변 방식' })).not.toBeInTheDocument();
        const mode = screen.getByRole('button', { name: '답변 방식, 기본' });
        fireEvent.click(mode);
        expect(await screen.findAllByRole('menuitemradio')).toHaveLength(3);
        fireEvent.click(screen.getByRole('menuitemradio', { name: '깊게 생각하기' }));
        expect(mode).toHaveAccessibleName('답변 방식, 깊게 생각하기');
        expect(localStorage.getItem('reserve:local-ai-effort:484')).toBe('high');
        localStorage.removeItem('reserve:local-ai-effort:484');
        const speed = screen.getByRole('combobox', { name: '답변 표시 속도' });
        const colors = screen.getByRole('combobox', { name: '내 말풍선 색' }).closest('.reserve-chat-setting-grid');
        expect(colors).toContainElement(screen.getByRole('combobox', { name: '대화 배경색' }));
        const assistant = speed.closest('.reserve-chat-setting-grid');
        expect(assistant).toContainElement(screen.getByRole('combobox', { name: '대화 기억 범위' }));
        expect(assistant.nextElementSibling).toHaveTextContent('보내요.');
        fireEvent.keyDown(speed, { key: 'ArrowDown', keyCode: 40, which: 40 });
        fireEvent.keyDown(speed, { key: 'ArrowDown', keyCode: 40, which: 40 });
        fireEvent.keyDown(speed, { key: 'Enter', keyCode: 13, which: 13 });
        await waitFor(() => expect(localStorage.getItem('reserve:local-ai-speed:484')).toBe('fast'));
        expect(speed).toHaveAccessibleDescription('답변이 준비되면 바로 보여줘요. 추가 차감은 없어요.');
        const hint = screen.getByText('답변이 준비되면 바로 보여줘요. 추가 차감은 없어요.');
        expect(hint.closest('.reserve-collapse-motion')).not.toHaveAttribute('data-enter-motion', 'none');
        localStorage.removeItem('reserve:local-ai-speed:484');
        for (const name of ['진행 애니메이션', 'PC 알림음', '메시지 미리보기', '방해 금지']) {
            const toggle = screen.getByRole('switch', { name });
            const initial = name !== '방해 금지';
            expect(toggle).toHaveAttribute('aria-checked', String(initial));
            fireEvent.click(toggle);
            expect(toggle).toHaveAttribute('aria-checked', String(!initial));
            fireEvent.click(toggle);
        }
        expect(onEnable).not.toHaveBeenCalled();
        rerender(<MemoryRouter><MessengerSettings user={user} headingLevel={1} /></MemoryRouter>);
        expect(screen.getByRole('switch', { name: '메시지 미리보기' })).toBeInTheDocument();
        expect(screen.queryByRole('switch', { name: 'PC 알림음' })).not.toBeInTheDocument();
        expect(screen.queryByRole('switch', { name: '방해 금지' })).not.toBeInTheDocument();
    });

    it.each([undefined, null, false, '', 0])('keeps real color preferences without rendering an absent notification control: %s', notificationControl => {
        const { container } = renderSettings({ notificationControl });
        expect(screen.getByRole('region', { name: '대화 환경' })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: '내 말풍선 색' })).toBeInTheDocument();
        expect(container.querySelector('.reserve-messenger-settings-environment')).not.toHaveTextContent(/^0$/);
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    });

    it.each(['/icons/R_logo.png', 'https://cdn.reserve.it.kr/users/1/profiles/photo.png', 'https://lh3.googleusercontent.com/design-example'])('displays the provided current-user photo at a safe address: %s', profileImage => {
        const { container } = renderSettings({ user: { id: 1, name: '김회원', profileImage } });
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        const image = avatar.querySelector('img');
        expect(image).toHaveAttribute('src', new URL(profileImage, window.location.origin).href);
        expect(image).toHaveAttribute('alt', '프로필');
        expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
        expect(image).toHaveAttribute('draggable', 'false');
        expect(avatar).toHaveAttribute('aria-hidden', 'true');
        expect(avatar).not.toHaveTextContent('김');
    });

    it('supports the header profile URL priority with a guarded uploaded-photo fallback', () => {
        const account = { id: 1, name: '김회원', profileImage: '/icons/R_logo.png', profileImageUrl: 'https://example.test/social-photo.png' };
        const { container, rerender } = renderSettings({ user: account });
        expect(container.querySelector('.reserve-messenger-settings-avatar img')).toHaveAttribute('src', account.profileImageUrl);
        rerender(<MemoryRouter><MessengerSettings user={{ ...account, profileImageUrl: 'javascript:alert(1)' }} /></MemoryRouter>);
        expect(container.querySelector('.reserve-messenger-settings-avatar img')).toHaveAttribute('src', new URL(account.profileImage, window.location.origin).href);
    });

    it.each(['', '  ', 'javascript:alert(1)', 'data:image/png;base64,example', 'blob:https://example.test/example', 'file:///photo.png', 'ftp://example.test/photo.png', 'https://user:password@example.test/photo.png', 'http://tracker.example/photo.png'])('uses the default profile icon without requesting an unsafe photo: %s', profileImage => {
        const { container } = renderSettings({ user: { name: '김회원', profileImage } });
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        expect(avatar.querySelector('img')).toBeNull();
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
        expect(avatar).not.toHaveTextContent('김');
        expect(container.querySelector('.reserve-messenger-avatar')).toBeNull();
    });

    it('falls back to the default profile icon rather than the operator brand after an image error', () => {
        const { container } = renderSettings({ user: { id: 1, name: '김회원', profileImage: '/icons/R_logo.png' } });
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        fireEvent.error(avatar.querySelector('img'));
        expect(avatar.querySelector('img')).toBeNull();
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
        expect(avatar).not.toHaveTextContent('김');
    });

    it('falls back to the neutral user icon after an image error when no name is supplied', () => {
        const { container } = renderSettings({ user: { id: 1, profileImage: '/icons/R_logo.png' } });
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        fireEvent.error(avatar.querySelector('img'));
        expect(avatar.querySelector('img')).toBeNull();
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
    });

    it('resets a failed image immediately when the photo changes and ignores a detached old-photo error', () => {
        const user = { id: 1, name: '김회원', profileImage: '/icons/R_logo.png' };
        const { container, rerender } = renderSettings({ user });
        const oldImage = container.querySelector('.reserve-messenger-settings-avatar img');
        fireEvent.error(oldImage);
        rerender(<MemoryRouter><MessengerSettings user={{ ...user, profileImage: '/icons/RESERVE_logo.png' }} /></MemoryRouter>);
        const currentImage = container.querySelector('.reserve-messenger-settings-avatar img');
        expect(currentImage).not.toBe(oldImage);
        expect(currentImage).toHaveAttribute('src', new URL('/icons/RESERVE_logo.png', window.location.origin).href);
        fireEvent.error(oldImage);
        expect(container.querySelector('.reserve-messenger-settings-avatar img')).toBe(currentImage);
    });

    it('removes the previous account photo immediately when the current user changes or logs out', () => {
        const { container, rerender } = renderSettings({ user: { id: 1, name: '김회원', email: 'first@example.test', profileImage: '/icons/R_logo.png' } });
        rerender(<MemoryRouter><MessengerSettings user={{ id: 2, name: '이회원', email: 'second@example.test' }} /></MemoryRouter>);
        const avatar = container.querySelector('.reserve-messenger-settings-avatar');
        expect(avatar.querySelector('img')).toBeNull();
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
        expect(avatar).not.toHaveTextContent('이');
        expect(screen.queryByText('first@example.test')).not.toBeInTheDocument();
        rerender(<MemoryRouter><MessengerSettings user={null} /></MemoryRouter>);
        expect(avatar.querySelector('img')).toBeNull();
        expect(avatar.querySelector('.anticon-user')).not.toBeNull();
        expect(screen.queryByText('second@example.test')).not.toBeInTheDocument();
    });

    it('resets photo failure across account identities even when both accounts provide the same photo URL', () => {
        const profileImage = '/icons/R_logo.png';
        const { container, rerender } = renderSettings({ user: { id: 1, name: '김회원', profileImage } });
        fireEvent.error(container.querySelector('.reserve-messenger-settings-avatar img'));
        rerender(<MemoryRouter><MessengerSettings user={{ id: 2, name: '이회원', profileImage }} /></MemoryRouter>);
        expect(container.querySelector('.reserve-messenger-settings-avatar img')).toHaveAttribute('src', new URL(profileImage, window.location.origin).href);
    });
});
