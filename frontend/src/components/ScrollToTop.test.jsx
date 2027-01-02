import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import ScrollToTop from './ScrollToTop';

let top;
let contentHeight;
const scrollDescriptor = Object.getOwnPropertyDescriptor(window, 'scrollY');
const heightDescriptor = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollHeight');
const linkedReview = '/store/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee?reviewId=73';
const sources = {
    예약: '/my-reservations?view=list&page=2&status=confirmed',
    카드: '/my-reservations?view=cards&page=3',
    웨이팅: '/my-reservations?tab=waiting&view=list&waitingPage=2',
    사업자: '/business?tab=reservations',
    프로필: '/profile?tab=stores',
    내가게: '/my-stores?view=cards',
    알림: '/feed/notifications',
    관리자: '/admin',
    임시저장: '/drafts',
    소식: '/benefits/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    게시물: '/feed/posts/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    예약안내: '/reservation-notice/42',
};

function Navigation() {
    const navigate = useNavigate();
    const location = useLocation();
    return <>
        <ScrollToTop />
        <output aria-label="현재 경로">{location.pathname}{location.search}</output>
        <button onClick={() => navigate('/messages?storeId=42')}>메시지</button>
        <button onClick={() => navigate('/messages', { replace: true })}>대화 목록</button>
        <button onClick={() => navigate('/search', { state: {
            searchEntry: true, searchOrigin: { key: location.key, left: window.scrollX, top: window.scrollY },
        } })}>검색 열기</button>
        <button onClick={() => navigate('/search?keyword=cafe', { replace: true, state: location.state })}>검색어 확정</button>
        <button onClick={() => navigate(-1)}>이전</button>
        <button onClick={() => navigate(1)}>다음</button>
        <button onClick={() => navigate('/my-activity?tab=reviews&page=2')}>내 리뷰 목록</button>
        <button onClick={() => navigate(linkedReview)}>가게 리뷰</button>
        <button onClick={() => navigate(linkedReview.split('?')[0])}>일반 가게 상세</button>
        <button onClick={() => navigate('/store/42')}>같은 가게 새 방문</button>
        <button onClick={() => navigate('/my-page')}>다른 화면</button>
        <button onClick={() => navigate('/stores?keyword=swipe')}>탐색 탭</button>
        <button onClick={() => navigate('/stores?keyword=swipe', { state: { reserveRouteMotion: 'swipe-settled' } })}>탐색으로 넘기기</button>
        {Object.entries(sources).map(([name, path]) => <button key={name} onClick={() => navigate(path)}>{name}</button>)}
        <button onClick={() => navigate(sources.게시물 + '#comments')}>댓글 바로가기</button>
        <main className="ant-layout-content">
            {location.pathname === '/my-reservations' && <div data-list-item-id="reservation:42">
                <Link to={linkedReview.split('?')[0]} className="reserve-booking-store-link"><strong>가게명</strong></Link>
            </div>}
        </main>
    </>;
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(150); });
const leaveStore = () => {
    top = 640;
    fireEvent.scroll(window);
    fireEvent.click(screen.getByRole('button', { name: '메시지', exact: true }));
    expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/messages?storeId=42');
};

describe('history scroll restoration', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        top = 0;
        contentHeight = 5000;
        Object.defineProperty(window, 'scrollY', { configurable: true, get: () => top });
        Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => contentHeight });
        vi.stubGlobal('requestAnimationFrame', callback => window.setTimeout(callback, 16));
        vi.stubGlobal('cancelAnimationFrame', handle => window.clearTimeout(handle));
        vi.spyOn(window, 'scrollTo').mockImplementation(position => { top = position.top; });
        render(<MemoryRouter initialEntries={['/store/42']}><Navigation /></MemoryRouter>);
    });

    afterEach(() => {
        cleanup();
        vi.clearAllTimers();
        vi.useRealTimers();
        delete document.documentElement.dataset.reserveModalOpen;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        if (scrollDescriptor) Object.defineProperty(window, 'scrollY', scrollDescriptor);
        else delete window.scrollY;
        if (heightDescriptor) Object.defineProperty(document.documentElement, 'scrollHeight', heightDescriptor);
        else delete document.documentElement.scrollHeight;
    });

    it.each(Object.entries(sources))('returns to the same %s entry immediately without scrolling down from the top', (name, path) => {
        fireEvent.click(screen.getByText(name));
        top = 1320;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByText('일반 가게 상세'));
        expect(top).toBe(0);
        window.scrollTo.mockClear();
        fireEvent.click(screen.getByText('이전'));
        expect(screen.getByLabelText('현재 경로')).toHaveTextContent(path);
        expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1320, left: 0, behavior: 'instant' });
    });

    it('keeps the underlying list position when the waiting detail dialog locks the page', () => {
        fireEvent.click(screen.getByText('웨이팅'));
        top = 790;
        fireEvent.scroll(window);
        document.documentElement.dataset.reserveModalOpen = 'true';
        top = 0;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByText('일반 가게 상세'));
        delete document.documentElement.dataset.reserveModalOpen;
        fireEvent.click(screen.getByText('이전'));
        expect(top).toBe(790);
    });

    it('leaves explicit comment anchors to the post and never reuses a store trip for a profile visit', async () => {
        const go = name => fireEvent.click(screen.getByText(name));
        go('댓글 바로가기');
        top = 650;
        fireEvent.scroll(window);
        go('일반 가게 상세');
        go('이전');
        await settle();
        expect(top).toBe(0);
        go('게시물');
        top = 400;
        fireEvent.scroll(window);
        go('일반 가게 상세');
        go('이전');
        expect(top).toBe(400);
        go('프로필');
        go('이전');
        await settle();
        expect(top).toBe(0);
    });

    it('distinguishes two visits to the same reservation URL and leaves in-place view changes alone', () => {
        const go = name => fireEvent.click(screen.getByText(name));
        go('예약');
        top = 850;
        fireEvent.scroll(window);
        go('가게명');
        go('예약');
        expect(top).toBe(0);
        top = 320;
        fireEvent.scroll(window);
        go('이전');
        go('이전');
        expect(top).toBe(850);
        go('다음');
        go('다음');
        expect(top).toBe(320);
        window.scrollTo.mockClear();
        go('카드');
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it('tracks the clicked title across delayed card image resizing until the user takes control', () => {
        let resize;
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { resize = callback; }
            observe() {}
            disconnect() { resize = undefined; }
        });
        let titleTop = 1550;
        vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(() => titleTop);
        vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}]);
        fireEvent.click(screen.getByText('카드'));
        top = 1200;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByText('가게명'));
        expect(top).toBe(0);
        titleTop = 1710;
        fireEvent.click(screen.getByText('이전'));
        expect(top).toBe(1360);
        titleTop = 1500;
        resize();
        expect(top).toBe(1150);
        fireEvent.pointerDown(document.body);
        expect(resize).toBeUndefined();
    });

    it('shows the last reservation immediately when the browser toolbar collapses on return', () => {
        vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(1400);
        vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}]);
        fireEvent.click(screen.getByText('예약'));
        top = 1100;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByText('가게명'));
        contentHeight = window.innerHeight + 1010;
        fireEvent.click(screen.getByText('이전'));
        expect(top).toBe(1010);
    });

    it('waits for a visible reservation skeleton to clear, and cancels on touch during a short reload', async () => {
        fireEvent.click(screen.getByText('예약'));
        top = 1270;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByText('가게명'));
        const skeleton = document.createElement('div');
        skeleton.className = 'reserve-route-skeleton';
        skeleton.getClientRects = () => [{}];
        screen.getByRole('main').append(skeleton);
        fireEvent.click(screen.getByText('이전'));
        await settle();
        expect(top).toBe(0);
        skeleton.remove();
        await settle();
        expect(top).toBe(1270);
        fireEvent.click(screen.getByText('가게명'));
        contentHeight = 900;
        fireEvent.click(screen.getByText('이전'));
        fireEvent.touchStart(window);
        top = 75;
        fireEvent.scroll(window);
        contentHeight = 5000;
        await settle();
        expect(top).toBe(75);
    });

    it('restores the store position after closing messages through history', async () => {
        leaveStore();
        expect(top).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: '이전', exact: true }));
        await settle();
        expect(top).toBe(640);
    });

    it('restores the activity and store entries on back and forward, and starts a new review visit at the top', async () => {
        const go = name => fireEvent.click(screen.getByRole('button', { name, exact: true }));
        go('내 리뷰 목록');
        top = 470;
        fireEvent.scroll(window);
        go('가게 리뷰');
        expect(top).toBe(0);
        top = 820;
        fireEvent.scroll(window);
        go('이전');
        await settle();
        expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/my-activity?tab=reviews&page=2');
        expect(top).toBe(470);
        go('다음');
        await settle();
        expect(screen.getByLabelText('현재 경로')).toHaveTextContent(linkedReview);
        expect(top).toBe(820);
        go('이전');
        await settle();
        go('가게 리뷰');
        expect(top).toBe(0);
    });

    it('opens a plain visit to the same store at the top and restores the review visit on back', async () => {
        fireEvent.click(screen.getByRole('button', { name: '가게 리뷰' }));
        top = 820;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByRole('button', { name: '일반 가게 상세' }));
        expect(top).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: '이전' }));
        await settle();
        expect(screen.getByLabelText('현재 경로')).toHaveTextContent(linkedReview);
        expect(top).toBe(820);
    });

    it('keeps the return position when the messages query is replaced', async () => {
        leaveStore();
        fireEvent.click(screen.getByRole('button', { name: '대화 목록', exact: true }));
        fireEvent.click(screen.getByRole('button', { name: '이전', exact: true }));
        await settle();
        expect(top).toBe(640);
    });

    it('does not reuse a previous entry position for a new visit to the same URL', async () => {
        leaveStore();
        fireEvent.click(screen.getByRole('button', { name: '같은 가게 새 방문', exact: true }));
        await settle();
        expect(top).toBe(0);
    });

    it('keeps the existing top policy for other destinations', async () => {
        leaveStore();
        fireEvent.click(screen.getByRole('button', { name: '다른 화면', exact: true }));
        await settle();
        expect(top).toBe(0);
    });

    it('restores the position of the tab already shown in the swipe without waiting for a second frame', () => {
        fireEvent.click(screen.getByRole('button', { name: '탐색 탭' }));
        top = 690;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByRole('button', { name: '다른 화면' }));
        expect(top).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: '탐색으로 넘기기' }));
        expect(top).toBe(690);
    });

    it('waits for return content and stops correcting after the user scrolls', async () => {
        leaveStore();
        contentHeight = 800;
        fireEvent.click(screen.getByRole('button', { name: '이전', exact: true }));
        await settle();
        expect(top).toBe(0);
        fireEvent.wheel(window);
        top = 120;
        fireEvent.scroll(window);
        contentHeight = 5000;
        await settle();
        expect(top).toBe(120);
    });

    it('restores the original review scroll position after searching and visiting a result', async () => {
        top = 1280;
        fireEvent.scroll(window);
        fireEvent.click(screen.getByRole('button', { name: '검색 열기' }));
        expect(top).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: '검색어 확정' }));

        fireEvent.click(screen.getByRole('button', { name: '같은 가게 새 방문' }));
        await settle();
        expect(top).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: '이전', exact: true }));
        expect(screen.getByLabelText('현재 경로')).toHaveTextContent('/search?keyword=cafe');

        contentHeight = 800;
        fireEvent.click(screen.getByRole('button', { name: '이전', exact: true }));
        await settle();
        expect(top).toBe(0);
        contentHeight = 5000;
        await settle();
        expect(top).toBe(1280);
    });
});
