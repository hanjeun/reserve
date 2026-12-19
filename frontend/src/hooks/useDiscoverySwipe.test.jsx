import { useEffect, useRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DiscoverySwipe from '../components/layout/DiscoverySwipe';
import DiscoveryNav from '../components/layout/DiscoveryNav';
import useDocumentTitle from './useDocumentTitle';
import { discoveryTabDestination } from '../utils/discoveryNavigation';

function NeighborPage() {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    useDocumentTitle('옆 탭 미리보기');
    useEffect(() => { navigate('?view=cards', { replace: true }); }, [navigate]);
    return <button type="button">{pathname} 본문</button>;
}

const renderNeighbor = location => <Routes location={location}><Route path="*" element={<NeighborPage />} /></Routes>;

function Page({ openCard }) {
    const content = useRef(null);
    const location = useLocation();
    return <><DiscoveryNav /><main ref={content}>
        <output aria-label="현재 경로">{location.pathname}{location.search}</output>
        <a href="/store/example" className="reserve-store-card-hit"
            onClick={event => { event.preventDefault(); openCard(); }}>가게 카드<img src="/fixture.png" alt="목록 사진" draggable /></a>
        <div data-discovery-swipe-ignore="true">배너</div>
        <input aria-label="검색" />
    </main><DiscoverySwipe contentRef={content} renderNeighbor={renderNeighbor} />
        <footer className="reserve-app-footer">현재 푸터</footer></>;
}

const show = (path = '/benefits') => {
    const openCard = vi.fn();
    render(<MemoryRouter initialEntries={[path]}><Page openCard={openCard} /></MemoryRouter>);
    return { openCard, card: screen.getByText('가게 카드'), content: screen.getByRole('main') };
};
function dispatch(target, type, properties) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.entries(properties).forEach(([key, value]) => Object.defineProperty(event, key, { value }));
    return fireEvent(target, event);
}
function touch(target, type, clientX, clientY, timeStamp) {
    const point = { identifier: 1, clientX, clientY };
    const ended = type === 'touchend';
    return dispatch(target, type, { timeStamp, touches: ended ? [] : [point], changedTouches: [point] });
}
function mouse(target, type, clientX, timeStamp) {
    return dispatch(target, type, { timeStamp, pointerType: 'mouse', pointerId: 1, button: 0,
        buttons: type === 'pointerup' ? 0 : 1, clientX, clientY: 100 });
}
beforeEach(() => { vi.stubGlobal('innerWidth', 390); });
afterEach(() => vi.unstubAllGlobals());

it('moves the live footer with the page and keeps the preview footer inert until cancellation or commit', async () => {
    const { card, content } = show('/stores');
    const footer = screen.getByText('현재 푸터');
    const offset = element => element.style.getPropertyValue('--reserve-discovery-swipe-x');
    touch(card, 'touchstart', 52, 230, 10);
    touch(card, 'touchmove', 210, 232, 140);
    await waitFor(() => expect(offset(footer)).toBe('158px'));
    expect(offset(footer)).toBe(offset(content));
    expect(footer).toHaveClass('reserve-discovery-swipe-dragging');
    const home = content.querySelector('[data-discovery-swipe-neighbor] .reserve-app-footer');
    expect(home).toHaveTextContent('이용안내');
    expect(home.closest('.reserve-discovery-preview-page')).toHaveClass('reserve-app-layout--home');
    expect(home.closest('[inert]')).toHaveAttribute('aria-hidden', 'true');
    touch(card, 'touchcancel', 210, 232, 160);
    expect(offset(footer)).toBe('0px');
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    expect(offset(footer)).toBe('');
    expect(home).not.toBeInTheDocument();
    touch(card, 'touchstart', 280, 230, 300);
    touch(card, 'touchmove', 95, 230, 420);
    await waitFor(() => expect(offset(footer)).toBe('-185px'));
    touch(card, 'touchend', 95, 230, 440);
    expect(offset(footer)).toBe('-390px');
    expect(footer).toHaveClass('reserve-discovery-swipe-settling');
    dispatch(footer, 'transitionend', { propertyName: 'translate' });
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/stores');
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    await waitFor(() => expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/benefits'));
    expect(offset(footer)).toBe('');
    expect(footer).not.toHaveClass('reserve-discovery-swipe-settling');
    expect(content.querySelector('.reserve-app-footer')).toBeNull();
});

it('tracks the underline with the adjacent page and resets it on cancellation and commit', async () => {
    const { card } = show();
    const nav = screen.getByRole('navigation', { name: '서비스 탐색' });
    nav.querySelectorAll('a').forEach((link, index) => {
        vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({ width: 70, left: index * 70 });
    });
    const offset = () => nav.style.getPropertyValue('--reserve-nav-swipe-x');
    touch(card, 'touchstart', 230, 90, 0);
    touch(card, 'touchmove', 35, 90, 200);
    await waitFor(() => expect(parseFloat(offset())).toBeCloseTo(35));
    expect(nav).toHaveAttribute('data-swipe', 'dragging');
    expect(nav.querySelector('[aria-current]')).toHaveTextContent('혜택');
    touch(card, 'touchcancel', 35, 90, 260);
    expect(parseFloat(offset())).toBe(0);
    await waitFor(() => expect(offset()).toBe(''));
    touch(card, 'touchstart', 50, 60, 500);
    touch(card, 'touchmove', 245, 60, 750);
    await waitFor(() => expect(parseFloat(offset())).toBeCloseTo(-35));
    touch(card, 'touchend', 245, 60, 810);
    expect(nav).toHaveAttribute('data-swipe', 'settling');
    expect(parseFloat(offset())).toBeCloseTo(-70);
    await waitFor(() => expect(nav.querySelector('[aria-current]')).toHaveTextContent('탐색'));
    expect(nav).not.toHaveAttribute('data-swipe');
});

it('respects reduced motion without losing the destination or moving the footer and underline', async () => {
    const match = window.matchMedia;
    const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
        ...match.call(window, query), matches: query === '(prefers-reduced-motion: reduce)',
    }));
    try {
        const { card, content } = show();
        const footer = screen.getByText('현재 푸터');
        const nav = screen.getByRole('navigation', { name: '서비스 탐색' });
        touch(card, 'touchstart', 260, 100, 10);
        touch(card, 'touchmove', 125, 101, 100);
        expect(nav).not.toHaveAttribute('data-swipe');
        expect(footer.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('');
        expect(content.querySelector('[data-discovery-swipe-neighbor]')).toBeNull();
        touch(card, 'touchend', 110, 102, 120);
        await waitFor(() => expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/waiting'));
        expect(footer).not.toHaveClass('reserve-discovery-swipe-settling');
    } finally {
        media.mockRestore();
    }
});

it('keeps a horizontal touch after pointer cancellation and changes one tab on a short flick', async () => {
    const { card, content, openCard } = show();
    const initialTitle = document.title;
    touch(card, 'touchstart', 260, 100, 10);
    expect(touch(card, 'touchmove', 230, 101, 45)).toBe(false);
    dispatch(card, 'pointercancel', { pointerType: 'touch', pointerId: 1 });
    await waitFor(() => expect(content).toHaveClass('reserve-discovery-swipe-dragging'));
    const adjacent = screen.getByText('/waiting 본문').closest('[data-discovery-swipe-neighbor]');
    expect(adjacent).toHaveAttribute('data-discovery-swipe-neighbor', 'next');
    expect(adjacent).toHaveAttribute('inert');
    expect(adjacent).toHaveAttribute('aria-hidden', 'true');
    expect(document.title).toBe(initialTitle);
    expect(screen.getByLabelText('현재 경로').textContent).toBe('/benefits');
    expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-30px');
    touch(card, 'touchend', 220, 101, 75);
    expect(content).toHaveClass('reserve-discovery-swipe-settling');
    expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-390px');
    expect(adjacent).toBeInTheDocument();
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    await waitFor(() => expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/waiting'));
    expect(adjacent).not.toBeInTheDocument();
    expect(content).not.toHaveClass('reserve-discovery-swipe-dragging');
    expect(fireEvent.click(card, { detail: 1 })).toBe(false);
    expect(openCard).not.toHaveBeenCalled();
});

it('keeps a previous draft redirect out of the feed tab preview', () => {
    const key = 'reserve:discovery-tab:v1:/feed';
    sessionStorage.setItem(key, JSON.stringify({ search: '?view=drafts&page=2', position: { top: 100, left: 0 } }));
    try { expect(discoveryTabDestination('/feed')).toEqual({ pathname: '/feed', search: '' }); }
    finally { sessionStorage.removeItem(key); }
});

it('reveals the neighbor on the other side when the drag reverses and keeps the current tab on cancellation', async () => {
    const { card, content } = show();
    touch(card, 'touchstart', 180, 100, 10);
    touch(card, 'touchmove', 134, 100, 70);
    expect(screen.getByText('/waiting 본문')).toBeInTheDocument();
    touch(card, 'touchmove', 229, 100, 180);
    expect(screen.queryByText('/waiting 본문')).not.toBeInTheDocument();
    expect(screen.getByText('/stores 본문').closest('[data-discovery-swipe-neighbor]'))
        .toHaveAttribute('data-discovery-swipe-neighbor', 'previous');
    await waitFor(() => expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('49px'));
    touch(card, 'touchend', 222, 100, 380);
    expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('0px');
    await waitFor(() => expect(screen.queryByText('/stores 본문')).not.toBeInTheDocument());
    expect(screen.getByLabelText('현재 경로').textContent).toBe('/benefits');
});

it('keeps the same neighbor through browser chrome height changes and cancels on width changes', async () => {
    const { card, content } = show('/stores');
    touch(card, 'touchstart', 90, 210, 10);
    touch(card, 'touchmove', 205, 210, 120);
    await waitFor(() => expect(content).toHaveClass('reserve-discovery-swipe-dragging'));
    const home = screen.getByText('/ 본문');
    vi.stubGlobal('innerHeight', window.innerHeight + 35);
    fireEvent(window, new Event('resize'));
    expect(touch(card, 'touchmove', 240, 210, 160)).toBe(false);
    await waitFor(() => expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('150px'));
    expect(screen.getByText('/ 본문')).toBe(home);

    vi.stubGlobal('innerWidth', 420);
    fireEvent(window, new Event('resize'));
    touch(card, 'touchend', 240, 210, 200);
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    expect(home).not.toBeInTheDocument();
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/stores');
});

it('lets a mostly vertical flick continue after a diagonal start', () => {
    const { card, content } = show();
    touch(card, 'touchstart', 260, 100, 10);
    expect(touch(card, 'touchmove', 239, 108, 25)).toBe(true);
    expect(touch(card, 'touchmove', 238, 146, 42)).toBe(true);
    expect(touch(card, 'touchmove', 234, 250, 67)).toBe(true);
    touch(card, 'touchend', 234, 250, 75);
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/benefits');
    expect(content).not.toHaveClass('reserve-discovery-swipe-dragging');
});

it('reveals Explore from Home early and keeps tracking after the thumb curves', async () => {
    const { card, content } = show('/');
    touch(card, 'touchstart', 355, 100, 10);
    expect(touch(card, 'touchmove', 342, 100, 30)).toBe(false);
    expect(screen.getByText('/stores 본문')).toBeInTheDocument();
    await waitFor(() => expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-13px'));

    expect(touch(card, 'touchmove', 195, 220, 125)).toBe(false);
    await waitFor(() => expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-160px'));
    touch(card, 'touchmove', 25, 225, 280);
    await waitFor(() => expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-330px'));
    touch(card, 'touchend', 25, 225, 320);
    expect(content.style.getPropertyValue('--reserve-discovery-swipe-x')).toBe('-390px');
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    await waitFor(() => expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/stores'));
});

it('mounts the adjacent page before snapping when the finger lifts before the first frame', async () => {
    const { card, content } = show('/');
    touch(card, 'touchstart', 220, 100, 10);
    touch(card, 'touchmove', 173, 100, 40);
    touch(card, 'touchend', 158, 100, 60);
    expect(screen.getByText('/stores 본문')).toBeInTheDocument();
    expect(screen.getByLabelText('현재 경로').textContent).toBe('/');
    await waitFor(() => expect(content).toHaveClass('reserve-discovery-swipe-settling'));
    dispatch(content, 'transitionend', { propertyName: 'translate' });
    await waitFor(() => expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/stores'));
});

it('returns a short mouse drag to its place and distinguishes the next click', async () => {
    const { card, content, openCard } = show();
    mouse(card, 'pointerdown', 240, 10);
    expect(mouse(window, 'pointermove', 202, 240)).toBe(false);
    await waitFor(() => expect(content).toHaveClass('reserve-discovery-swipe-dragging'));
    mouse(window, 'pointerup', 202, 450);
    expect(content).toHaveClass('reserve-discovery-swipe-settling');
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/benefits');
    fireEvent.click(card, { detail: 1 });
    expect(openCard).not.toHaveBeenCalled();
    mouse(card, 'pointerdown', 230, 470);
    mouse(window, 'pointerup', 230, 480);
    fireEvent.click(card, { detail: 1 });
    expect(openCard).toHaveBeenCalledOnce();
});

it('allows a list image to be dragged by mouse while keeping swipe gestures on touch', () => {
    const { content } = show('/stores');
    const photo = screen.getByRole('img', { name: '목록 사진' });
    mouse(photo, 'pointerdown', 250, 10);
    expect(dispatch(photo, 'dragstart', {})).toBe(true);
    expect(mouse(window, 'pointermove', 130, 40)).toBe(true);
    mouse(window, 'pointerup', 130, 75);
    expect(content).not.toHaveClass('reserve-discovery-swipe-dragging');
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/stores');
    touch(photo, 'touchstart', 250, 100, 110);
    expect(touch(photo, 'touchmove', 195, 100, 160)).toBe(false);
    expect(screen.getByText('/benefits 본문')).toBeInTheDocument();
});

it.each(['vertical', 'banner', 'input', 'edge', 'wide'])('preserves the %s gesture', scenario => {
    const { card, content } = show();
    const target = scenario === 'banner' ? screen.getByText('배너')
        : scenario === 'input' ? screen.getByRole('textbox') : card;
    if (scenario === 'wide') vi.stubGlobal('innerWidth', 1280);
    const x = scenario === 'edge' ? 16 : 260;
    const y = scenario === 'vertical' ? 230 : 100;
    touch(target, 'touchstart', x, 100, 10);
    expect(touch(target, 'touchmove', x - 110, y, 45)).toBe(true);
    touch(target, 'touchend', x - 110, y, 75);
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/benefits');
    expect(content).not.toHaveClass('reserve-discovery-swipe-dragging');
});
