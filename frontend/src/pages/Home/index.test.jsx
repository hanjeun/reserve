import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Home from './index';
import MockBookingForm from './sections/mockups/MockBookingForm';
import { storeKeys } from '../../hooks/queryKeys';
import { storeService, tourismService } from '../../services';
import { saveDiscoveryRegion } from '../../utils/discoveryRegion';
import { viewStorageKey } from '../../utils/viewMode';

const FIRST_STORE_PUBLIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECOND_STORE_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const { navigate, locationRequest, setLiveLocation, messageInfo, locationState } = vi.hoisted(() => ({
    navigate: vi.fn(),
    locationRequest: vi.fn(),
    setLiveLocation: vi.fn(),
    messageInfo: vi.fn(),
    locationState: { requesting: false, user: null },
}));

vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return { ...actual, useNavigate: () => navigate };
});

vi.mock('../../services', () => ({
    storeService: { getStores: vi.fn(), getRegions: vi.fn() },
    tourismService: { getRegionPhotos: vi.fn(), getCachedRegionPhotos: vi.fn(() => []) },
}));

vi.mock('../../hooks/useGeolocation', () => ({
    default: () => ({ request: locationRequest, requesting: locationState.requesting }),
}));

vi.mock('../../hooks/useMessage', () => ({
    default: () => ({ message: { info: messageInfo } }),
}));

vi.mock('../../store/useAuthStore', () => ({
    default: Object.assign(selector => selector({ user: locationState.user, isLoggedIn: Boolean(locationState.user) }), {
        getState: () => ({ user: locationState.user, sessionRevision: 0 }),
        subscribe: () => () => {},
    }),
}));

vi.mock('../../store/useLocationStore', () => ({
    default: selector => selector({ setLiveLocation }),
}));

const renderHome = (initialEntries = ['/'], providedClient) => {
    const queryClient = providedClient ?? new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={initialEntries}>
                <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/store/:id" element={<p>가게 상세 화면</p>} />
                    <Route path="/stores" element={<BannerDestination />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
};

function BannerDestination() {
    const location = useLocation();
    return <output data-testid="banner-entry">{location.state?.reserveDiscoveryEntry}</output>;
}

const prepareBannerScroll = () => {
    const section = screen.getByRole('region', { name: '서비스 추천' });
    const track = section.querySelector('.reserve-discovery-banner-track');
    Object.defineProperties(track, {
        clientWidth: { configurable: true, value: 400 },
        scrollWidth: { configurable: true, value: 1220 },
        scrollLeft: { configurable: true, writable: true, value: 0 },
    });
    Array.from(track.children).forEach((slide, index) => {
        Object.defineProperty(slide, 'offsetLeft', { configurable: true, value: index * 410 });
    });
    track.scrollTo = vi.fn(({ left }) => {
        track.scrollLeft = left;
        fireEvent.scroll(track);
    });
    return { section, track };
};

it('keeps the booking preview count and request operable by keyboard', async () => {
    const user = userEvent.setup();
    render(<MockBookingForm />);
    const less = screen.getByRole('button', { name: '인원 줄이기' });
    const more = screen.getByRole('button', { name: '인원 늘리기' });
    expect(less).toBeDisabled();
    more.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('2명')).toBeVisible();
    less.focus();
    await user.keyboard(' ');
    expect(less).toBeDisabled();
    const request = screen.getByRole('textbox', { name: '요청 사항' });
    await user.type(request, '창가 자리');
    expect(request).toHaveValue('창가 자리');
    expect(request).toHaveAttribute('maxlength', '200');
});

describe('app discovery home', () => {
    const visibilityByElement = new Map();
    beforeEach(() => {
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback) { this.callback = callback; }
            observe(element) { visibilityByElement.set(element, this.callback); }
            disconnect() {}
        });
        saveDiscoveryRegion('');
        navigate.mockClear();
        locationRequest.mockReset();
        locationRequest.mockResolvedValue(null);
        setLiveLocation.mockClear();
        messageInfo.mockClear();
        locationState.requesting = false;
        locationState.user = null;
        window.scrollTo = vi.fn();
        storeService.getStores.mockReset();
        storeService.getRegions.mockReset();
        tourismService.getCachedRegionPhotos.mockClear();
        tourismService.getRegionPhotos.mockReset();
        tourismService.getRegionPhotos.mockResolvedValue([]);
        storeService.getStores.mockResolvedValue({
            content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '모던 필라테스', rating: 4.9, reviewCount: 10 }],
        });
        storeService.getRegions.mockResolvedValue([
            { name: '서울', count: 2, areas: [{ name: '종로구', count: 2 }] },
            { name: '경기', count: 1, areas: [{ name: '안산시', count: 1 }] },
        ]);
    });

    afterEach(() => {
        visibilityByElement.clear();
        sessionStorage.removeItem(viewStorageKey('/stores'));
        vi.unstubAllGlobals();
    });

    it('추천 목록은 한 번만 구독하고 지역 사진은 지역 선택창을 처음 열 때 준비해요', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        renderHome(['/'], client);
        const nationwide = storeKeys.list({ page: 0, size: 4, sort: 'rating' });
        expect(client.getQueryCache().find({ queryKey: nationwide }).getObserversCount()).toBe(1);
        const section = screen.getByRole('region', { name: '지역별 BEST' });
        act(() => visibilityByElement.get(section)([{ isIntersecting: true }]));
        expect(await within(section).findByRole('list', { name: '서울 가게' })).toBeVisible();
        expect(tourismService.getCachedRegionPhotos).not.toHaveBeenCalled();
        expect(tourismService.getRegionPhotos).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: '전체 지역' }));
        expect(await screen.findByRole('dialog')).toBeVisible();
        expect(tourismService.getCachedRegionPhotos).toHaveBeenCalledWith(['경기', '서울']);
        expect(tourismService.getRegionPhotos).toHaveBeenCalledTimes(1);
        expect(storeService.getRegions).toHaveBeenCalledTimes(1);
    });

    it('지역별 BEST는 가까워질 때 읽고 선택한 지역의 조회 결과를 재사용해요', async () => {
        const user = userEvent.setup();
        storeService.getStores.mockImplementation(async ({ region }) => ({
            content: region === '서울' ? [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '서울 가게' }]
                : [{ id: 4, publicId: SECOND_STORE_PUBLIC_ID, name: '경기 가게' }],
        }));
        renderHome(['/?region=서울']);
        const section = screen.getByRole('region', { name: '지역별 BEST' });
        const regional = within(section);
        expect(storeService.getRegions).not.toHaveBeenCalled();
        const skeleton = regional.getByRole('status', { name: '지역별 가게를 불러오는 중' });
        expect(skeleton).toHaveAttribute('aria-busy', 'true');
        expect(skeleton.querySelector('.reserve-skeleton-block:not(.reserve-skeleton-block--local)')).toBeNull();

        act(() => visibilityByElement.get(section)([{ isIntersecting: true }]));
        expect(await regional.findByRole('link', { name: '서울 가게 상세 보기' })).toHaveAttribute('href', `/store/${FIRST_STORE_PUBLIC_ID}`);
        expect(regional.getByRole('tab', { name: '서울' })).toHaveAttribute('aria-selected', 'true');
        expect(storeService.getRegions).toHaveBeenCalledTimes(1);
        expect(storeService.getStores).toHaveBeenCalledExactlyOnceWith({ page: 0, size: 4, sort: 'rating', region: '서울' }, expect.any(AbortSignal));

        const results = regional.getByRole('list', { name: '서울 가게' }).closest('[data-discovery-swipe-ignore]');
        const point = { identifier: 1, clientX: 220, clientY: 100 };
        fireEvent.touchStart(results, { touches: [point] });
        fireEvent.touchEnd(results, { touches: [], changedTouches: [{ ...point, clientX: 216, clientY: 180 }] });
        expect(regional.getByRole('tab', { name: '서울' })).toHaveAttribute('aria-selected', 'true');
        let resolveGyeonggi;
        storeService.getStores.mockImplementationOnce(() => new Promise(resolve => { resolveGyeonggi = resolve; }));
        const animate = vi.fn(() => ({ cancel: vi.fn() }));
        const animationProperty = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
        Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
        try {
            fireEvent.touchStart(results, { touches: [point] });
            fireEvent.touchEnd(results, { touches: [], changedTouches: [{ ...point, clientX: 100 }] });
            expect(regional.getByRole('tab', { name: '경기' })).toHaveAttribute('aria-selected', 'true');
            expect(regional.getByRole('status', { name: '지역별 가게를 불러오는 중' }).querySelectorAll('.reserve-store-list-row')).toHaveLength(1);
            const horizontalMotions = () => animate.mock.calls.filter(([frames]) => frames[0]?.transform === 'translateX(12px)');
            expect(horizontalMotions()).toHaveLength(1);
            expect(horizontalMotions()[0][1]).toMatchObject({ duration: 150 });

            await act(async () => resolveGyeonggi({ content: [{ id: 4, publicId: SECOND_STORE_PUBLIC_ID, name: '경기 가게' }] }));
            expect(await regional.findByRole('link', { name: '경기 가게 상세 보기' })).toBeVisible();
            expect(horizontalMotions()).toHaveLength(1);
            expect(regional.queryByRole('link', { name: /전체 보기/ })).not.toBeInTheDocument();
            expect(storeService.getStores).toHaveBeenLastCalledWith({ page: 0, size: 4, sort: 'rating', region: '경기' }, expect.any(AbortSignal));
        } finally {
            if (animationProperty) Object.defineProperty(HTMLElement.prototype, 'animate', animationProperty);
            else delete HTMLElement.prototype.animate;
        }

        await user.click(regional.getByRole('tab', { name: '서울' }));
        expect(regional.getByRole('link', { name: '서울 가게 상세 보기' })).toBeVisible();
        expect(storeService.getStores).toHaveBeenCalledTimes(2);
    });

    it('지역별 BEST가 화면에 들어오면 교차 알림을 놓쳐도 목록을 한 번만 조회해요', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(storeKeys.regions(), [{ name: '서울', count: 2 }]);
        renderHome(['/'], client);
        const section = screen.getByRole('region', { name: '지역별 BEST' });
        const regional = within(section);
        expect(regional.getByRole('tab', { name: '서울' })).toBeVisible();
        expect(regional.getByRole('status')).toHaveAttribute('aria-busy', 'true');
        const bounds = vi.spyOn(section, 'getBoundingClientRect').mockReturnValue({
            width: 400, height: 220, left: 20, right: 420, top: 1500, bottom: 1720,
        });
        fireEvent.scroll(window);
        await waitFor(() => expect(bounds).toHaveBeenCalled());
        expect(storeService.getStores).toHaveBeenCalledTimes(1);
        bounds.mockReturnValue({ width: 400, height: 220, left: 20, right: 420, top: 240, bottom: 460 });
        fireEvent.scroll(window);
        fireEvent.resize(window);
        expect(await regional.findByRole('list', { name: '서울 가게' })).toBeVisible();
        expect(regional.queryByRole('status')).toBeNull();
        expect(storeService.getRegions).not.toHaveBeenCalled();
        expect(storeService.getStores).toHaveBeenCalledTimes(2);
        bounds.mockRestore();
    });

    it('홈 복귀 직후에는 캐시를 표시하고 교차 알림 전에도 다른 지역을 선택할 수 있어요', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(storeKeys.regions(), [{ name: '서울', count: 1 }, { name: '경기', count: 1 }]);
        client.setQueryData(storeKeys.list({ page: 0, size: 4, sort: 'rating', region: '서울' }), {
            content: [{ id: 4, publicId: SECOND_STORE_PUBLIC_ID, name: '서울 가게' }],
        });
        renderHome(['/'], client);
        const regional = within(screen.getByRole('region', { name: '지역별 BEST' }));
        expect(regional.getByRole('link', { name: '서울 가게 상세 보기' })).toBeVisible();
        expect(regional.queryByRole('status')).toBeNull();
        fireEvent.click(regional.getByRole('tab', { name: '경기' }));
        expect(await regional.findByRole('list', { name: '경기 가게' })).toBeVisible();
        expect(storeService.getStores).toHaveBeenCalledTimes(2);
        expect(storeService.getStores).toHaveBeenLastCalledWith(expect.objectContaining({ region: '경기' }), expect.any(AbortSignal));
    });

    it('잘못된 지역 응답에서도 홈의 추천 목록과 빠른 메뉴를 유지해요', async () => {
        storeService.getRegions.mockResolvedValueOnce({ content: [] });
        renderHome(['/']);
        const section = screen.getByRole('region', { name: '지역별 BEST' });
        act(() => visibilityByElement.get(section)([{ isIntersecting: true }]));
        expect(await within(section).findByText('아직 보여드릴 지역별 가게가 없어요.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '메시지' })).toBeInTheDocument();
        expect(screen.getByText('모던 필라테스')).toBeInTheDocument();
    });

    it('keeps cached recommendation rows visible when a background read fails', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        const key = storeKeys.list({ page: 0, size: 4, sort: 'rating' });
        client.setQueryData(key, { content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '읽던 가게', rating: 4.9, reviewCount: 10 }] });
        renderHome(['/'], client);
        expect(await screen.findByText('읽던 가게')).toBeInTheDocument();
        storeService.getStores.mockRejectedValue({ status: 503 });
        await act(async () => { await client.refetchQueries({ queryKey: key, exact: true }); });
        expect(screen.getByText('읽던 가게')).toBeInTheDocument();
        expect(await screen.findByText('최신 정보를 불러오지 못했어요.')).toBeInTheDocument();
        expect(screen.queryByText('추천 가게를 불러오지 못했어요.')).toBeNull();
        client.clear();
    });

    it('replaces a cached empty success with only an error after a failed refresh and restores empty after retry', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        const key = storeKeys.list({ page: 0, size: 4, sort: 'rating' });
        const emptyPage = { content: [] };
        storeService.getStores.mockResolvedValueOnce(emptyPage)
            .mockRejectedValueOnce({ status: 503 })
            .mockResolvedValueOnce(emptyPage);
        const view = renderHome(['/'], client);
        const recommendations = within(screen.getByRole('region', { name: '이런 곳은 어때요?' }));
        try {
            expect(await recommendations.findByText('아직 추천할 가게가 없어요.')).toBeInTheDocument();
            expect(client.getQueryState(key).status).toBe('success');
            expect(recommendations.queryByRole('alert')).toBeNull();

            await act(async () => { await client.refetchQueries({ queryKey: key, exact: true }); });

            expect(await recommendations.findByText('추천 가게를 불러오지 못했어요.')).toBeInTheDocument();
            expect(recommendations.getAllByRole('alert')).toHaveLength(1);
            expect(recommendations.queryByText('아직 추천할 가게가 없어요.')).toBeNull();
            expect(recommendations.queryByText('최신 정보를 불러오지 못했어요.')).toBeNull();
            expect(client.getQueryData(key)).toEqual(emptyPage);

            await userEvent.setup().click(recommendations.getByRole('button', { name: '다시 불러오기' }));

            expect(await recommendations.findByText('아직 추천할 가게가 없어요.')).toBeInTheDocument();
            expect(recommendations.queryByRole('alert')).toBeNull();
            expect(recommendations.queryByText('추천 가게를 불러오지 못했어요.')).toBeNull();
            expect(recommendations.queryByText('최신 정보를 불러오지 못했어요.')).toBeNull();
            expect(client.getQueryState(key).status).toBe('success');
            expect(storeService.getStores).toHaveBeenCalledTimes(3);
        } finally {
            view.unmount();
            client.clear();
        }
    });

    it('shows the operation-guide photo as the first home banner, service domains, and recommended stores', async () => {
        renderHome();

        const guide = screen.getByRole('link', { name: 'RESERVE 이용안내 보기' });
        expect(guide).toHaveAttribute('href', '/guide/common');
        expect(guide).toHaveClass('reserve-discovery-banner', 'reserve-discovery-banner--current');
        expect(guide.querySelector('img')).toHaveAttribute('src', '/images/discovery-v3/operation-guide-cover-v1.webp');
        expect(within(guide).getByText('RESERVE 이용 안내')).toBeInTheDocument();
        expect(guide).toHaveTextContent(/예약 전에 확인하면,\s*더 편리해요/);
        expect(within(guide).getByText('예약·웨이팅부터 가게 운영까지 확인하세요')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '운동 · 웰니스 가게 둘러보기' }))
            .toHaveAttribute('href', '/stores?domain=SPORTS&region=all');
        expect(await screen.findByText('모던 필라테스')).toBeInTheDocument();
        expect(storeService.getStores).toHaveBeenCalledWith({ page: 0, size: 4, sort: 'rating' }, expect.any(AbortSignal));
    });

    it('keeps the guide copy inside the hero link rather than a separately loaded notice block', async () => {
        renderHome();

        expect(screen.getAllByRole('link', { name: 'RESERVE 이용안내 보기' })).toHaveLength(1);
        expect(screen.queryByText('예약 확인부터 가게 운영과 광고 관리까지 필요한 흐름을 안내합니다.')).toBeNull();
    });

    it('marks the active snapped banner and passes a scoped entrance hint to its store destination', async () => {
        const user = userEvent.setup();
        renderHome();
        const banners = screen.getAllByRole('link', { name: /둘러보기$/ }).filter(link => link.classList.contains('reserve-discovery-banner'));
        expect(banners).toHaveLength(3);
        expect(screen.getByRole('link', { name: 'RESERVE 이용안내 보기' })).toHaveClass('reserve-discovery-banner--current');
        expect(banners[0]).not.toHaveClass('reserve-discovery-banner--current');
        expect(banners[1]).not.toHaveClass('reserve-discovery-banner--current');
        await user.click(banners[0]);
        expect(screen.getByTestId('banner-entry')).toHaveTextContent('featured-banner');
    });

    it('가려진 사진만 골격 시작 조건에서 빼고 조금이라도 보이면 다시 포함해요', () => {
        renderHome();
        const { section, track } = prepareBannerScroll();
        const [first, , lazy] = track.querySelectorAll('img');
        const report = visibilityByElement.get(lazy);
        act(() => report([
            { target: first, isIntersecting: true, intersectionRatio: 1 },
            { target: section, isIntersecting: true, intersectionRatio: 1 },
            { target: lazy, isIntersecting: false, intersectionRatio: 0 },
        ]));
        expect(first).not.toHaveAttribute('data-skeleton-offscreen');
        expect(lazy).toHaveAttribute('data-skeleton-offscreen');
        expect(lazy).toHaveAttribute('loading', 'lazy');
        act(() => report([{ target: lazy, isIntersecting: true, intersectionRatio: 0.01 }]));
        expect(lazy).not.toHaveAttribute('data-skeleton-offscreen');
    });

    it('auto-advances only while the featured banner is visible and pauses for pointer attention', () => {
        vi.useFakeTimers();
        try {
            renderHome();
            const { section, track } = prepareBannerScroll();
            const reportVisibility = visibilityByElement.get(section);
            act(() => { vi.advanceTimersByTime(6000); });
            expect(track.scrollTo).not.toHaveBeenCalled();
            act(() => { reportVisibility([{ target: section, isIntersecting: true, intersectionRatio: 0.01 }]); });
            act(() => { vi.advanceTimersByTime(6000); });
            expect(track.scrollTo).not.toHaveBeenCalled();
            act(() => { reportVisibility([{ target: section, isIntersecting: true, intersectionRatio: 0.5 }]); });
            act(() => { vi.advanceTimersByTime(6000); });
            expect(track.scrollTo).toHaveBeenLastCalledWith({ left: 410, behavior: 'smooth' });
            expect(section.querySelector('.reserve-discovery-banner-next')).toHaveTextContent('2 / 4');

            fireEvent.pointerEnter(section, { pointerType: 'mouse' });
            act(() => { vi.advanceTimersByTime(6000); });
            expect(track.scrollTo).toHaveBeenCalledTimes(1);
            fireEvent.pointerLeave(section, { pointerType: 'mouse' });
            act(() => { vi.advanceTimersByTime(6000); });
            expect(track.scrollTo).toHaveBeenLastCalledWith({ left: 820, behavior: 'smooth' });
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not auto-advance in reduced-motion mode but keeps manual banner navigation', () => {
        const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
            matches: query.includes('prefers-reduced-motion'),
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
        }));
        vi.useFakeTimers();
        try {
            renderHome();
            const { section, track } = prepareBannerScroll();
            act(() => { vi.advanceTimersByTime(12000); });
            expect(track.scrollTo).not.toHaveBeenCalled();
            fireEvent.click(section.querySelector('.reserve-discovery-banner-next'));
            expect(track.scrollTo).toHaveBeenLastCalledWith({ left: 410, behavior: 'auto' });
        } finally {
            vi.useRealTimers();
            matchMedia.mockRestore();
        }
    });

    it('keeps the slide indicator usable when ResizeObserver is unavailable', () => {
        const originalObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = undefined;
        try {
            renderHome();
            const { section, track } = prepareBannerScroll();
            track.scrollLeft = 410;
            fireEvent(window, new Event('resize'));
            expect(section.querySelector('.reserve-discovery-banner-next')).toHaveTextContent('2 / 4');
        } finally {
            globalThis.ResizeObserver = originalObserver;
        }
    });

    it('reuses the store list row for recommendations: photo, name, description, rating and category without address', async () => {
        storeService.getStores.mockResolvedValue({ content: [
            { id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '모던 필라테스', description: '소규모 레슨 안내', category: '운동', address: '서울시 중구', rating: 4.9, reviewCount: 10, mainImageUrl: 'https://cdn.reserve.it.kr/users/1/stores/3/thumbnails/cover.png', mainImageWidth: 960, mainImageHeight: 640 },
            { id: 4, publicId: SECOND_STORE_PUBLIC_ID, name: '작은 공방', mainImageUrl: '/uploads/square.png', mainImageWidth: 512, mainImageHeight: 512, reviewCount: 0 },
        ] });
        renderHome();
        const first = await screen.findByRole('link', { name: '모던 필라테스 상세 보기' });
        expect(first).toHaveClass('reserve-store-list-row-link');
        expect(first.closest('ul')).toHaveClass('reserve-discovery-store-list', 'reserve-store-list-rows');
        expect(first).toHaveAttribute('href', `/store/${FIRST_STORE_PUBLIC_ID}`);
        const photo = within(first).getByRole('img', { name: '모던 필라테스 대표 이미지' });
        expect(photo).toHaveAttribute('src', 'https://cdn.reserve.it.kr/users/1/stores/3/thumbnails/cover.png');
        expect(photo.parentElement).toHaveClass('reserve-store-list-row-image');
        expect(photo).toHaveClass('reserve-store-list-row-photo');
        expect(photo).not.toHaveAttribute('width');
        expect(photo).not.toHaveAttribute('height');
        expect(photo).toHaveAttribute('loading', 'lazy');
        const body = first.querySelector('.reserve-store-list-row-body');
        expect(photo.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(body.firstElementChild).toHaveTextContent('모던 필라테스');
        expect(body.children[1]).toHaveClass('reserve-store-list-row-description');
        expect(body.children[2]).toHaveClass('reserve-store-list-row-meta');
        const meta = body.lastElementChild;
        expect(meta.firstElementChild).toHaveClass('reserve-store-list-row-rating');
        expect(meta.lastElementChild).toHaveClass('reserve-store-identity-text');
        expect(within(first).getByText('4.9')).toBeInTheDocument();
        expect(within(first).getByText('(10)')).toBeInTheDocument();
        expect(within(first).getByText('소규모 레슨 안내')).toBeInTheDocument();
        expect(within(first).getByText('운동')).toBeInTheDocument();
        expect(within(first).queryByText(/서울시 중구/)).toBeNull();
        expect(first.querySelector('a, button, input, [role="button"]')).toBeNull();
        const second = screen.getByRole('link', { name: '작은 공방 상세 보기' });
        const square = within(second).getByRole('img');
        expect(square.getAttribute('src')).toMatch(/\/uploads\/square\.png$/);
        expect(within(second).getByText('0.0')).toBeInTheDocument();
        expect(within(second).getByText('(0)')).toBeInTheDocument();
        expect(second.querySelector('.reserve-store-list-row-rating svg').closest('[aria-hidden="true"]')).toBeTruthy();
        expect(within(second).queryByText('아직 리뷰가 없어요')).toBeNull();
        expect(second.querySelector('.reserve-store-list-row-description')).toBeNull();
    });

    it.each([
        { rating: 4.8, reviewCount: 0, score: '0.0', count: '(0)' },
        { rating: '4.7', reviewCount: '1234', score: '4.7', count: '(1,234)' },
        { rating: 'invalid', reviewCount: 3, score: '0.0', count: '(3)' },
    ])('uses the shared safe rating/count summary in recommendations: %j', async (values) => {
        storeService.getStores.mockResolvedValue({ content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '추천 가게', ...values }] });
        renderHome();
        const card = await screen.findByRole('link', { name: '추천 가게 상세 보기' });
        expect(within(card).getByText(values.score)).toBeInTheDocument();
        expect(within(card).getByText(values.count)).toBeInTheDocument();
        expect(within(card).queryByText('아직 리뷰가 없어요')).toBeNull();
        expect(card).not.toHaveTextContent('NaN');
    });

    it('opens the real detail route by keyboard from a recommendation card', async () => {
        const user = userEvent.setup();
        renderHome();
        const link = await screen.findByRole('link', { name: '모던 필라테스 상세 보기' });
        link.focus();
        expect(link).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(await screen.findByText('가게 상세 화면')).toBeInTheDocument();
    });

    it('shows four store-list-row skeletons while the store query is pending', async () => {
        let resolve;
        const promise = new Promise(success => { resolve = success; });
        storeService.getStores.mockReturnValueOnce(promise);
        renderHome();
        const grid = screen.getByRole('status', { name: '추천 가게를 불러오는 중' });
        expect(grid).toHaveClass('reserve-discovery-store-list', 'reserve-store-list-rows');
        expect(grid).toHaveAttribute('aria-busy', 'true');
        expect(grid.children).toHaveLength(4);
        Array.from(grid.children).forEach(card => {
            expect(card).toHaveClass('reserve-store-list-row', 'reserve-store-list-row-skeleton');
            expect(card.querySelector('.reserve-store-list-row-image')).toBeTruthy();
            expect(card.querySelector('.reserve-store-list-row-body .reserve-store-list-row-meta')).toBeTruthy();
            expect(card.querySelector('a, button')).toBeNull();
        });
        await act(async () => {
            resolve({ content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '모던 필라테스' }] });
            await promise;
        });
        expect(await screen.findByRole('link', { name: '모던 필라테스 상세 보기' })).toBeInTheDocument();
        expect(screen.queryByRole('status', { name: '추천 가게를 불러오는 중' })).toBeNull();
    });

    it('keeps successful no-store results separate from recommendation failures', async () => {
        storeService.getStores.mockResolvedValue({ content: [] });
        renderHome();
        expect(await screen.findByText('아직 추천할 가게가 없어요.')).toBeInTheDocument();
        expect(screen.queryByText('추천 가게를 불러오지 못했어요.')).toBeNull();
        expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
        expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/stores?sort=rating&region=all');
    });

    it('preserves the error retry without turning a failed request into empty cards', async () => {
        const user = userEvent.setup();
        storeService.getStores.mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '모던 필라테스', rating: 4.9, reviewCount: 10 }] });
        renderHome();
        expect(await screen.findByText('추천 가게를 불러오지 못했어요.')).toBeInTheDocument();
        expect(screen.queryByText('아직 추천할 가게가 없어요.')).toBeNull();
        await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(await screen.findByRole('link', { name: '모던 필라테스 상세 보기' })).toBeInTheDocument();
        expect(storeService.getStores).toHaveBeenCalledTimes(2);
    });

    it('retains long HTML-like names and descriptions as literal, nonexecutable card text', async () => {
        const name = '<script>window.hacked=true</script>' + '긴 가게 이름'.repeat(30);
        const description = '<img src=x onerror="window.hacked=true">' + '원문 안내'.repeat(50);
        storeService.getStores.mockResolvedValue({ content: [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name, description, rating: 4.76, reviewCount: 1234 }] });
        renderHome();
        const card = await screen.findByRole('link', { name: `${name} 상세 보기` });
        expect(card.querySelector('strong').textContent).toBe(name);
        expect(card.querySelector('.reserve-store-list-row-description').textContent).toBe(description);
        expect(within(card).getByText('4.8')).toBeInTheDocument();
        expect(within(card).getByText('(1,234)')).toBeInTheDocument();
        expect(card.querySelector('script, img[src="x"], [onerror]')).toBeNull();
    });

    it('keeps search in the shared header and does not request location on entry', () => {
        renderHome();

        expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '현재 위치로' })).toBeEnabled();
        expect(screen.getByRole('button', { name: '전체 지역' })).toHaveAttribute('aria-haspopup', 'dialog');
        expect(locationRequest).not.toHaveBeenCalled();
    });

    it('restores the tab region when returning to a home URL without region filters', async () => {
        saveDiscoveryRegion('경기 안산시');
        renderHome();
        expect(screen.getByRole('button', { name: '경기도 안산시' })).toBeInTheDocument();
        await waitFor(() => expect(storeService.getStores).toHaveBeenCalledWith({
            page: 0, size: 4, sort: 'rating', region: '경기 안산시',
        }, expect.any(AbortSignal)));
        expect(screen.getByRole('link', { name: '전체 보기' }))
            .toHaveAttribute('href', '/stores?sort=rating&region=%EA%B2%BD%EA%B8%B0+%EC%95%88%EC%82%B0%EC%8B%9C');
    });

    it('prioritizes a valid URL region and an explicit whole-region selection over saved choices', async () => {
        saveDiscoveryRegion('경기 안산시');
        const first = renderHome(['/?region=서울 종로구']);
        await waitFor(() => expect(storeService.getStores).toHaveBeenCalledWith({
            page: 0, size: 4, sort: 'rating', region: '서울 종로구',
        }, expect.any(AbortSignal)));
        first.unmount();
        storeService.getStores.mockClear();
        renderHome(['/?region=']);
        expect(screen.getByRole('button', { name: '전체 지역' })).toBeInTheDocument();
        await waitFor(() => expect(storeService.getStores).toHaveBeenCalledWith({ page: 0, size: 4, sort: 'rating' }, expect.any(AbortSignal)));
    });

    it('opens the shared region sheet and applies a real district to recommendations and links', async () => {
        const user = userEvent.setup();
        renderHome();

        await user.click(screen.getByRole('button', { name: '전체 지역' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('지역 선택')).toBeInTheDocument();
        expect(within(dialog).getByText('제주특별자치도')).toBeInTheDocument();
        await user.click(within(dialog.querySelector('.reserve-region-sheet-groups')).getByRole('button', { name: /서울특별시/ }));
        await user.click(within(dialog.querySelector('.reserve-region-sheet-areas')).getByRole('button', { name: /종로구/ }));
        await user.click(within(dialog).getByRole('button', { name: '서울특별시 종로구 적용' }));

        await waitFor(() => expect(storeService.getStores).toHaveBeenCalledWith({
            page: 0, size: 4, sort: 'rating', region: '서울 종로구',
        }, expect.any(AbortSignal)));
        expect(within(document.querySelector('.reserve-discovery-location')).getByRole('button', { name: '서울특별시 종로구' }))
            .toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/stores?sort=rating&region=%EC%84%9C%EC%9A%B8+%EC%A2%85%EB%A1%9C%EA%B5%AC');
        expect(screen.getByRole('link', { name: /오늘의 한 끼/ })).toHaveAttribute('href', '/stores?domain=FOOD&region=%EC%84%9C%EC%9A%B8+%EC%A2%85%EB%A1%9C%EA%B5%AC');
        expect(locationRequest).not.toHaveBeenCalled();
    });

    it('allows a zero-store province, shows its empty state, and resets back to nationwide', async () => {
        const user = userEvent.setup();
        storeService.getStores.mockImplementation(async params => ({
            content: params.region ? [] : [{ id: 3, publicId: FIRST_STORE_PUBLIC_ID, name: '모던 필라테스' }],
        }));
        renderHome();

        await user.click(screen.getByRole('button', { name: '전체 지역' }));
        let dialog = await screen.findByRole('dialog');
        await user.click(within(dialog.querySelector('.reserve-region-sheet-groups')).getByRole('button', { name: /제주특별자치도/ }));
        expect(within(dialog).getByText(/현재 등록된 가게가 없어요/)).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: '제주특별자치도 적용' }));
        expect(await screen.findByText('이 지역에 등록된 가게가 없어요.')).toBeInTheDocument();
        expect(storeService.getStores).toHaveBeenCalledWith({ page: 0, size: 4, sort: 'rating', region: '제주' }, expect.any(AbortSignal));

        await user.click(screen.getByRole('button', { name: '제주특별자치도' }));
        dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: '초기화' }));
        await user.click(within(dialog).getByRole('button', { name: '전국 적용' }));
        expect(await screen.findByRole('link', { name: '모던 필라테스 상세 보기' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '전체 지역' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/stores?sort=rating&region=all');
    });

    it('dismisses the region sheet with Escape without changing the selected region', async () => {
        const user = userEvent.setup();
        renderHome();
        await user.click(screen.getByRole('button', { name: '전체 지역' }));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.getByRole('button', { name: '전체 지역' })).toHaveAttribute('aria-expanded', 'false');
        expect(storeService.getStores).toHaveBeenCalledTimes(1);
    });

    it('does not navigate with a saved position when leaving home cancels the pending request', async () => {
        let finish;
        locationState.user = { id: 17, latitude: 37, longitude: 127 };
        locationRequest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        const home = renderHome();
        fireEvent.click(screen.getByRole('button', { name: '현재 위치로' }));
        expect(locationRequest).toHaveBeenCalledWith({ showError: false });
        home.unmount();
        await act(async () => finish(null));
        expect(navigate).not.toHaveBeenCalledWith(expect.stringMatching(/^\/stores/));
        expect(messageInfo).not.toHaveBeenCalled();
    });

    it('requests location only after a click and opens nearby stores with rounded coordinates', async () => {
        const user = userEvent.setup();
        const position = { latitude: 37.321234, longitude: 126.812876 };
        locationRequest.mockResolvedValue(position);
        renderHome();

        expect(locationRequest).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: '현재 위치로' }));

        expect(locationRequest).toHaveBeenCalledTimes(1);
        expect(locationRequest).toHaveBeenCalledWith({ showError: true });
        expect(setLiveLocation).toHaveBeenCalledWith(position);
        expect(navigate).toHaveBeenCalledWith('/stores?view=cards&region=all&domain=all&sort=distance&page=1', { state: { distanceKey: expect.any(String) } });
    });

    it('keeps the selected region and saved list view on the first distance URL', async () => {
        const user = userEvent.setup();
        sessionStorage.setItem(viewStorageKey('/stores'), 'list');
        locationRequest.mockResolvedValue({ latitude: 37.321234, longitude: 126.812876 });
        renderHome(['/\u003fregion=서울 종로구']);

        await user.click(screen.getByRole('button', { name: '현재 위치로' }));

        expect(navigate).toHaveBeenCalledWith('/stores?view=list&region=%EC%84%9C%EC%9A%B8+%EC%A2%85%EB%A1%9C%EA%B5%AC&domain=all&sort=distance&page=1', { state: { distanceKey: expect.any(String) } });
    });

    it('stays on home when location is unavailable and no saved address exists', async () => {
        const user = userEvent.setup();
        renderHome();
        // 최초 URL 정규화와 사용자의 위치 요청을 구분한다.
        navigate.mockClear();

        await user.click(screen.getByRole('button', { name: '현재 위치로' }));

        expect(locationRequest).toHaveBeenCalledTimes(1);
        expect(setLiveLocation).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('reuses the store list saved-address fallback without replacing live location', async () => {
        const user = userEvent.setup();
        locationState.user = { latitude: 37.580987, longitude: 126.979432 };
        renderHome();

        await user.click(screen.getByRole('button', { name: '현재 위치로' }));

        expect(locationRequest).toHaveBeenCalledWith({ showError: false });
        expect(messageInfo).toHaveBeenCalledWith('마이페이지에 등록된 위치 기준으로 정렬할게요.');
        expect(navigate).toHaveBeenCalledWith('/stores?view=cards&region=all&domain=all&sort=distance&page=1', { state: { distanceKey: expect.any(String) } });
        expect(setLiveLocation).not.toHaveBeenCalled();
    });

    it('does not suppress a location failure for invalid saved coordinates', async () => {
        const user = userEvent.setup();
        locationState.user = { latitude: 120, longitude: 45 };
        renderHome();
        navigate.mockClear();

        await user.click(screen.getByRole('button', { name: '현재 위치로' }));

        expect(locationRequest).toHaveBeenCalledWith({ showError: true });
        expect(messageInfo).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('disables the location action while the existing hook is requesting', () => {
        locationState.requesting = true;
        renderHome();

        expect(screen.getByRole('button', { name: '위치 확인 중' }))
            .toBeDisabled();
        expect(screen.getByRole('button', { name: '위치 확인 중' }))
            .toHaveAttribute('aria-busy', 'true');
        expect(locationRequest).not.toHaveBeenCalled();
    });
});
