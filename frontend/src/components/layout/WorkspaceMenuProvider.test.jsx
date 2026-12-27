import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Header from './Header';
import WorkspaceLayout from './WorkspaceLayout';
import WorkspaceMenuProvider from './WorkspaceMenuProvider';
import { FlagOutlined, InboxOutlined } from '../common/icons';

const viewport = vi.hoisted(() => ({ width: 1200, reducedMotion: true }));
vi.mock('../../hooks/useWindowWidth', () => ({ useWindowWidth: () => viewport.width }));
vi.mock('../../hooks/useReducedMotion', () => ({ default: () => viewport.reducedMotion }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(
    selector => selector ? selector({ isLoggedIn: true }) : { isLoggedIn: true },
    { getState: () => ({ isLoggedIn: true }), subscribe: () => () => {} },
) }));
vi.mock('./HeaderAccountMenu', () => ({ default: () => <button>내 계정 메뉴 열기</button> }));

const groups = [{ key: 'reviews', label: '신고 관리', items: [
    { key: 'feed', label: '피드 신고', icon: FlagOutlined },
    { key: 'comments', label: '댓글 신고', icon: InboxOutlined },
] }];

function Workspace({ block = false }) {
    const [activeKey, setActiveKey] = useState('feed');
    const [text, setText] = useState('');
    return <><Header /><WorkspaceLayout title="관리자 패널"
        groups={groups} activeKey={activeKey} hrefFor={key => `?tab=${key}`} onSelect={key => {
            if (block) return false;
            setActiveKey(key); return true;
        }}><input aria-label="검토 메모" value={text} onChange={event => setText(event.target.value)} /></WorkspaceLayout></>;
}
const setup = block => render(<MemoryRouter initialEntries={['/admin']}>
    <WorkspaceMenuProvider><Workspace block={block} /></WorkspaceMenuProvider>
</MemoryRouter>);

beforeEach(() => {
    viewport.width = 1200; viewport.reducedMotion = true;
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('workspace header menu and work preservation', () => {
    it.each([['smooth', false], ['instant', true]])('uses %s for the heading and clipped sidebar link', async (behavior, reducedMotion) => {
        viewport.reducedMotion = reducedMotion;
        vi.spyOn(window, 'scrollY', 'get').mockReturnValue(240);
        setup();
        const link = screen.getByRole('link', { name: '댓글 신고' });
        const sidebar = link.closest('.reserve-workspace-sider-viewport');
        const scrollSidebar = vi.fn();
        sidebar.scrollBy = scrollSidebar;
        vi.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 320 });
        vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({ top: 322, bottom: 366 });
        fireEvent.click(link);
        await waitFor(() => expect(screen.getByRole('heading', { name: '댓글 신고' })).toHaveFocus());
        expect(scrollSidebar).toHaveBeenCalledExactlyOnceWith({ top: 46, behavior });
        expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior });
    });

    it('첫 진입 높이에서 섹션을 바꿔도 제목으로 초점만 옮겨요', () => {
        viewport.reducedMotion = false;
        setup();
        const heading = screen.getByRole('heading', { name: '피드 신고' });
        vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: 96, bottom: 140 });
        const next = screen.getByRole('link', { name: '댓글 신고' });
        fireEvent.click(next);
        expect(screen.getByRole('heading', { name: '댓글 신고' })).toHaveFocus();
        fireEvent.click(next);
        fireEvent.click(screen.getByRole('link', { name: '피드 신고' }));
        expect(heading).toHaveFocus();
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it('창을 스크롤하면 고정 위치를 양방향으로 부드럽게 따라가고 메뉴를 접을 때 모션을 끝내요', () => {
        viewport.reducedMotion = false;
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        let scroll = 0;
        vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
        const elementRect = HTMLElement.prototype.getBoundingClientRect;
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
            return this.matches('.reserve-workspace-sider') ? { top: Math.max(88, 160 - scroll) } : elementRect.call(this);
        });
        setup();
        const toggle = screen.getByRole('button', { name: '관리자 패널 메뉴 접기' });
        const sidebar = document.getElementById(toggle.getAttribute('aria-controls'));
        const translation = () => sidebar.style.getPropertyValue('--workspace-sider-translate');
        const moveTo = position => {
            scroll = position;
            fireEvent.scroll(window);
            act(() => vi.advanceTimersToNextFrame());
        };

        moveTo(60);
        expect(translation()).toBe('');
        moveTo(100);
        const shift = () => parseFloat(translation().split(' ')[1]);
        const initialShift = shift();
        expect(initialShift).toBeLessThan(0);
        act(() => vi.advanceTimersToNextFrame());
        expect(shift()).toBeGreaterThan(initialShift);
        act(() => vi.advanceTimersByTime(320));
        expect(translation()).toBe('');

        for (const position of [101, 102, 101, 103, 102]) {
            moveTo(position);
            expect(translation()).toBe('');
        }

        moveTo(60);
        expect(shift()).toBeGreaterThan(0);
        fireEvent.click(toggle);
        expect(translation()).toBe('');
        moveTo(100);
        expect(translation()).toBe('');
    });

    it('설정 창 잠금·복원과 목록 높이 변경에는 메뉴가 튀지 않고 실제 스크롤은 계속 따라가요', () => {
        viewport.reducedMotion = false;
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        let scroll = 640;
        let height = 2400;
        vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
        vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => height);
        setup();
        const sidebar = screen.getByRole('link', { name: '피드 신고' }).closest('.reserve-workspace-sider-viewport');
        const shift = () => sidebar.style.getPropertyValue('--workspace-sider-translate');
        const move = top => {
            scroll = top;
            fireEvent.scroll(window);
            act(() => vi.advanceTimersToNextFrame());
        };
        try {
            document.documentElement.dataset.reserveModalOpen = 'true';
            move(0);
            expect(shift()).toBe('');
            delete document.documentElement.dataset.reserveModalOpen;
            scroll = 640;
            fireEvent(document, new CustomEvent('reserve:modal-unlocked'));
            move(640);
            expect(shift()).toBe('');
            height = 1200;
            move(432);
            expect(shift()).toBe('');
            move(350);
            expect(shift()).not.toBe('');
        } finally {
            delete document.documentElement.dataset.reserveModalOpen;
        }
    });

    it('제목으로 자동 이동할 때는 별도 추종 모션을 겹치지 않고 소수점 단위의 메뉴 위치를 유지해요', () => {
        viewport.reducedMotion = false;
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        let scroll = 450;
        vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
        setup();
        const link = screen.getByRole('link', { name: '댓글 신고' });
        const sidebar = link.closest('.reserve-workspace-sider-viewport');
        sidebar.scrollBy = vi.fn();
        vi.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue({ top: 80, bottom: 340 });
        vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({ top: 296.25, bottom: 340.25 });
        fireEvent.click(link);
        expect(sidebar.scrollBy).not.toHaveBeenCalled();
        const { top } = window.scrollTo.mock.calls.at(-1)[0];
        expect(top).toBeLessThan(scroll);
        for (const y of [(top + scroll) / 2, top]) {
            scroll = y;
            fireEvent.scroll(window);
            act(() => vi.advanceTimersToNextFrame());
            expect(sidebar.style.getPropertyValue('--workspace-sider-translate')).toBe('');
        }
    });

    it('collapses only desktop navigation and retains the current input through reopening', async () => {
        setup();
        fireEvent.change(screen.getByRole('textbox', { name: '검토 메모' }), { target: { value: '작성 중인 메모' } });
        const toggle = screen.getByRole('button', { name: '관리자 패널 메뉴 접기' });
        const sidebar = document.getElementById(toggle.getAttribute('aria-controls'));
        fireEvent.click(toggle);
        expect(sidebar).toHaveAttribute('inert');
        expect(sidebar).toHaveAttribute('aria-hidden', 'true');
        expect(screen.queryByRole('navigation', { name: '관리자 패널 메뉴' })).toBeNull();
        expect(screen.getByRole('textbox', { name: '검토 메모' })).toHaveValue('작성 중인 메모');
        fireEvent.click(screen.getByRole('button', { name: '관리자 패널 메뉴 펼치기' }));
        expect(sidebar).not.toHaveAttribute('inert');
        expect(screen.getByRole('navigation', { name: '관리자 패널 메뉴' })).toBeVisible();
        expect(screen.getByRole('textbox', { name: '검토 메모' })).toHaveValue('작성 중인 메모');
        await screen.findByRole('button', { name: '내 계정 메뉴 열기' });
    });

    it('keeps the mobile drawer and work open when guarded selection is rejected', async () => {
        viewport.width = 390; setup(true);
        fireEvent.change(screen.getByRole('textbox', { name: '검토 메모' }), { target: { value: '유지할 메모' } });
        fireEvent.click(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' }));
        fireEvent.click(await screen.findByRole('link', { name: '댓글 신고' }));
        await waitFor(() => expect(screen.getByRole('button', { name: '관리자 패널 메뉴 닫기' })).toHaveAttribute('aria-expanded', 'true'));
        expect(screen.getByRole('heading', { name: '피드 신고' })).toBeVisible();
        expect(screen.getByRole('textbox', { name: '검토 메모' })).toHaveValue('유지할 메모');
    });

    it('closes the drawer after accepted selection and focuses the selected work heading', async () => {
        viewport.width = 390; setup(false);
        fireEvent.click(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' }));
        fireEvent.click(await screen.findByRole('link', { name: '댓글 신고' }));
        await waitFor(() => expect(screen.queryByRole('navigation', { name: '관리자 패널 메뉴' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('heading', { name: '댓글 신고' })).toHaveFocus());
        expect(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('returns focus to the header menu when Escape closes the mobile drawer', async () => {
        viewport.width = 390; setup(false);
        fireEvent.click(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' }));
        fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape', keyCode: 27 });
        await waitFor(() => expect(screen.queryByRole('navigation', { name: '관리자 패널 메뉴' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' })).toHaveFocus());
        expect(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' })).toHaveAttribute('data-input-modality', 'keyboard');
    });

    it('preserves pointer focus origin when the drawer close button returns focus', async () => {
        viewport.width = 390; setup(false);
        const menu = screen.getByRole('button', { name: '관리자 패널 메뉴 열기' });
        fireEvent.pointerDown(menu, { pointerType: 'touch' });
        fireEvent.click(menu);
        const close = await screen.findByRole('button', { name: '메뉴 닫기' });
        fireEvent.pointerDown(close, { pointerType: 'touch' });
        fireEvent.click(close);
        await waitFor(() => expect(screen.queryByRole('navigation', { name: '관리자 패널 메뉴' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' })).toHaveFocus());
        expect(screen.getByRole('button', { name: '관리자 패널 메뉴 열기' })).toHaveAttribute('data-input-modality', 'pointer');
    });
});
