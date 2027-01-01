import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { DiscoveryPreviewContext } from '../../components/layout/discoveryPreviewContext';
import PropTypes from 'prop-types';
import {
    ArrowRightOutlined,
    DownOutlined,
    EnvironmentOutlined,
    RightOutlined,
} from '../../components/common/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bindDiscoverySwipe } from '../../utils/bindDiscoverySwipe';
import { Tabs } from 'antd';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AnimatedContent from '../../components/common/AnimatedContent';
import DataState from '../../components/common/DataState';
import LoadingImage from '../../components/common/LoadingImage';
import ServiceDomainIcon from '../../components/common/ServiceDomainIcon';
import ChoiceIllustration from '../../components/common/ChoiceIllustration';
import { lazyPage } from '../../components/layout/publicPageLoader';
import StoreListRow from '../../components/store/StoreListRow';
import StoreListRowSkeleton from '../../components/store/StoreListRowSkeleton';
import { SERVICE_DOMAIN_OPTIONS } from '../../constants';
import { DISCOVERY_ASSET_ROOT as ASSET_ROOT, SERVICE_DOMAIN_IMAGES } from '../../constants/discovery';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useDiscoveryRegion from '../../hooks/useDiscoveryRegion';
import useListQueryNormalization from '../../hooks/useListQueryNormalization';
import useDistanceSort from '../../hooks/useDistanceSort';
import useMessagesEntry from '../../hooks/useMessagesEntry';
import useReducedMotion from '../../hooks/useReducedMotion';
import useAuthStore from '../../store/useAuthStore';
import useLocationStore from '../../store/useLocationStore';
import { normalizeListQueryParams } from '../../utils/listQueryParams';
import { resolveViewMode } from '../../utils/viewMode';
import { isBlockingListReadError } from '../../hooks/liveUpdateQueries';
import { storeKeys } from '../../hooks/queryKeys';
import { storeService } from '../../services';
import { formatRegionLabel, REGION_OPTIONS } from '../../constants/regions';
import { getSeasonEffect } from '../../components/common/seasonal-preview/seasonEffect';
import useSeasonEffectPreference from '../../components/common/seasonal-preview/useSeasonEffectPreference';

const RegionSheet = lazyPage(() => import('../../components/discovery/RegionSheet'));
const SeasonalPreview = lazy(() => import('../../components/common/seasonal-preview/SeasonalPreview')
    .catch(() => ({ default: () => null })));

const withRegion = (path, region) => {
    if (!path.startsWith('/stores')) return path;
    const [pathname, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    params.set('region', region || 'all');
    return `${pathname}?${params.toString()}`;
};

const SHORTCUTS = [
    ...SERVICE_DOMAIN_OPTIONS.map(domain => ({
        key: domain.value,
        label: domain.shortLabel,
        accessibleLabel: domain.label + ' 가게 둘러보기',
        to: '/stores?domain=' + encodeURIComponent(domain.value),
        ...SERVICE_DOMAIN_IMAGES[domain.value],
    })),
    { key: 'rating', label: '평점순', to: '/stores?sort=rating', asset: 'quick-top-rated' },
    { key: 'favorites', label: '관심 가게', to: '/profile?tab=favorites&kind=stores', asset: 'quick-favorite' },
    { key: 'reservations', label: '내 예약', to: '/my-reservations', asset: 'quick-my-reservations' },
    { key: 'messages', label: '메시지', to: '/messages', asset: 'quick-messages' },
];

const SHORTCUT_GROUPS = [
    { key: 'services', title: '서비스별로 찾기', items: SHORTCUTS.filter(shortcut => SERVICE_DOMAIN_IMAGES[shortcut.key]) },
    { key: 'quick', title: '빠른 메뉴', items: SHORTCUTS.filter(shortcut => !SERVICE_DOMAIN_IMAGES[shortcut.key]) },
];

const FEATURED_SLIDES = [
    {
        key: 'operation-guide',
        asset: 'operation-guide-cover-v1',
        desktopAsset: 'operation-guide-cover-desktop-v1',
        to: '/guide/common',
        accessibleLabel: 'RESERVE 이용안내 보기',
        kicker: 'RESERVE 이용 안내',
        title: ['예약 전에 확인하면,', '더 편리해요'],
        description: '예약·웨이팅부터 가게 운영까지 확인하세요',
    },
    {
        key: 'dining',
        asset: 'dining-cover',
        desktopAsset: 'dining-cover-desktop-v1',
        to: '/stores?domain=FOOD',
        kicker: '맛집 · 카페',
        title: ['오늘의 한 끼,', '어디서 만날까요?'],
        description: '마음에 드는 맛집을 찾아보세요',
    },
    {
        key: 'class',
        asset: 'class-cover',
        desktopAsset: 'class-cover-desktop-v1',
        to: '/stores?domain=PERFORMANCE',
        kicker: '공연 · 클래스',
        title: ['잠깐의 몰입,', '새로운 취미 하나'],
        description: '나를 위한 시간을 예약해보세요',
    },
    {
        key: 'popup',
        asset: 'popup-cover',
        desktopAsset: 'popup-cover-desktop-v1',
        to: '/stores?domain=POPUP',
        kicker: '팝업 · 대관',
        title: ['이번 주의 발견,', '가보고 싶은 공간'],
        description: '새로운 공간을 둘러보세요',
    },
];
const FEATURED_AUTO_ADVANCE_MS = 6000;

const HOME_STORE_LIMIT = 4;
const REGIONAL_LOAD_MARGIN = 240;
const REGIONAL_OPTIONS = ['서울', '경기', ...REGION_OPTIONS.map(({ value }) => value).filter(value => value !== '서울' && value !== '경기')];
const ratedStoresQuery = region => {
    const params = { page: 0, size: HOME_STORE_LIMIT, sort: 'rating', ...(region ? { region } : {}) };
    return {
        queryKey: storeKeys.list(params),
        queryFn: ({ signal }) => storeService.getStores(params, signal),
        staleTime: 180_000,
        refetchOnReconnect: false,
    };
};
const storeContent = page => page?.content ?? [];

function SectionHeading({ title, description, action }) {
    return (
        <div className="reserve-discovery-section-heading">
            <div className="reserve-discovery-section-copy">
                <h2>{title}</h2>
                {description && <p>{description}</p>}
            </div>
            {action}
        </div>
    );
}

SectionHeading.propTypes = {
    title: PropTypes.node.isRequired,
    description: PropTypes.string,
    action: PropTypes.node,
};

function FeaturedCarousel({ region = '' }) {
    const featuredRef = useRef(null);
    const trackRef = useRef(null);
    const pointerInputRef = useRef(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const activeIndexRef = useRef(0);
    const [manualNavigationCount, setManualNavigationCount] = useState(0);
    const [isPageVisible, setIsPageVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
    const [isInViewport, setIsInViewport] = useState(() => typeof IntersectionObserver === 'undefined');
    const [isPointerOver, setIsPointerOver] = useState(false);
    const [isKeyboardFocusWithin, setIsKeyboardFocusWithin] = useState(false);
    const reducedMotion = useReducedMotion();

    const updateActiveSlide = useCallback(() => {
        const track = trackRef.current;
        if (!track) return;
        const origin = track.children[0].offsetLeft;
        let nearest = 0;
        let distance = Infinity;
        Array.from(track.children).forEach((slide, index) => {
            const nextDistance = Math.abs(slide.offsetLeft - origin - track.scrollLeft);
            if (nextDistance < distance) {
                nearest = index;
                distance = nextDistance;
            }
        });
        activeIndexRef.current = nearest;
        setActiveIndex(nearest);
    }, []);

    useEffect(() => {
        const track = trackRef.current;
        if (!track) return;
        // 반응형 폭이 바뀌어 네이티브 scroll-snap이 재배치되어도 표시 번호를 맞춘다.
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateActiveSlide);
            return () => window.removeEventListener('resize', updateActiveSlide);
        }
        const observer = new ResizeObserver(updateActiveSlide);
        observer.observe(track);
        return () => observer.disconnect();
    }, [updateActiveSlide]);

    useEffect(() => {
        if (typeof IntersectionObserver === 'undefined') return undefined;
        const featured = featuredRef.current;
        if (!featured) return undefined;
        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (entry.target === featured) setIsInViewport(entry.intersectionRatio >= 0.25);
                // 가로로 가려진 지연 로딩 사진이 문서 전체의 골격 애니메이션을 계속 돌리지 않게 해요.
                else entry.target.toggleAttribute('data-skeleton-offscreen', !entry.isIntersecting);
            }
        }, { threshold: [0, 0.25] });
        observer.observe(featured);
        trackRef.current.querySelectorAll('img').forEach(image => observer.observe(image));
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const updateVisibility = () => setIsPageVisible(document.visibilityState === 'visible');
        document.addEventListener('visibilitychange', updateVisibility);
        return () => document.removeEventListener('visibilitychange', updateVisibility);
    }, []);

    const showNextSlide = useCallback(async () => {
        const track = trackRef.current;
        if (!track) return;
        // 마지막 슬라이드에서 처음으로 돌아가며 모바일 트랙의 좌우 여백도 고려한다.
        const maxScroll = track.scrollWidth - track.clientWidth;
        const nextIndex = (activeIndex + 1) % FEATURED_SLIDES.length;
        const image = track.children[nextIndex]?.querySelector('img');
        // 첫 슬라이드 복귀를 포함해 다음 반응형 사진을 해독한 뒤 이동한다.
        if (image && typeof image.decode === 'function') {
            try { await image.decode(); } catch { /* 사진 실패로 다음 이동을 막지 않는다. */ }
        }
        if (trackRef.current !== track || !track.isConnected || activeIndexRef.current !== activeIndex || document.hidden) return;
        const nextLeft = nextIndex === 0
            ? 0
            : Math.min(track.children[nextIndex].offsetLeft - track.children[0].offsetLeft, maxScroll);
        track.scrollTo({
            left: nextLeft,
            behavior: reducedMotion ? 'auto' : 'smooth',
        });
    }, [activeIndex, reducedMotion]);

    useEffect(() => {
        if (reducedMotion || !isPageVisible || !isInViewport || isPointerOver || isKeyboardFocusWithin) return undefined;
        const timer = window.setTimeout(showNextSlide, FEATURED_AUTO_ADVANCE_MS);
        return () => window.clearTimeout(timer);
    }, [isPageVisible, isInViewport, isPointerOver, isKeyboardFocusWithin, manualNavigationCount, reducedMotion, showNextSlide]);

    const handleKeyboardInput = () => {
        pointerInputRef.current = false;
        setIsKeyboardFocusWithin(true);
    };

    const handleNextClick = () => {
        setManualNavigationCount(count => count + 1);
        showNextSlide();
    };

    return (
        <section
            ref={featuredRef}
            className="reserve-discovery-featured"
            aria-label="서비스 추천"
            aria-roledescription="캐러셀"
            onPointerEnter={event => {
                if (event.pointerType === 'mouse' || event.pointerType === 'pen') setIsPointerOver(true);
            }}
            onPointerLeave={event => {
                if (event.pointerType === 'mouse' || event.pointerType === 'pen') setIsPointerOver(false);
            }}
            onPointerDown={() => { pointerInputRef.current = true; }}
            onFocus={() => {
                if (!pointerInputRef.current) setIsKeyboardFocusWithin(true);
            }}
            onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    pointerInputRef.current = false;
                    setIsKeyboardFocusWithin(false);
                }
            }}
        >
            <div
                ref={trackRef}
                className="reserve-discovery-banner-track"
                onScroll={updateActiveSlide}
            >
                {FEATURED_SLIDES.map((slide, index) => (
                    <Link
                        key={slide.key}
                        to={withRegion(slide.to, region)}
                        state={{ reserveDiscoveryEntry: 'featured-banner' }}
                        onKeyDown={handleKeyboardInput}
                        className={'reserve-discovery-banner' + (index === activeIndex ? ' reserve-discovery-banner--current' : '')}
                        aria-label={slide.accessibleLabel ?? (slide.title.join(' ') + ' — ' + slide.kicker + ' 둘러보기')}
                    >
                        <picture>
                            <source
                                media="(min-width: 900px)"
                                srcSet={ASSET_ROOT + slide.desktopAsset + '.' + (slide.extension ?? 'webp')}
                            />
                            <LoadingImage
                                src={ASSET_ROOT + slide.asset + '.' + (slide.extension ?? 'webp')}
                                alt=""
                                width={960}
                                height={640}
                                loading={index === 0 || index === activeIndex || index === (activeIndex + 1) % FEATURED_SLIDES.length ? 'eager' : 'lazy'}
                                fetchPriority={index === 0 ? 'high' : 'auto'}
                                draggable={false}
                            />
                        </picture>
                        <span className="reserve-discovery-banner-copy">
                            <span className="reserve-discovery-banner-kicker">{slide.kicker}</span>
                            <strong>{slide.title[0]}<br />{slide.title[1]}</strong>
                            <span className="reserve-discovery-banner-description">{slide.description}</span>
                        </span>
                    </Link>
                ))}
            </div>
            <button
                type="button"
                className="reserve-discovery-banner-next reserve-photo-count"
                onClick={handleNextClick}
                onKeyDown={handleKeyboardInput}
                aria-label="다음 추천 배너 보기"
            >
                <span>{activeIndex + 1} / {FEATURED_SLIDES.length}</span>
                <RightOutlined aria-hidden="true" />
            </button>
        </section>
    );
}

FeaturedCarousel.propTypes = { region: PropTypes.string };

function DiscoveryShortcuts({ region = '' }) {
    const { onMessagesLinkClick } = useMessagesEntry();
    return (
        <section id="home-services" className="reserve-discovery-shortcuts" aria-labelledby="home-services-title">
            <h2 id="home-services-title" className="reserve-discovery-visually-hidden">서비스 둘러보기</h2>
            <div className="reserve-discovery-shortcut-grid">
                {SHORTCUT_GROUPS.map(group => (
                    <div key={group.key} className={'reserve-discovery-shortcut-group reserve-discovery-shortcut-group--' + group.key}>
                        <h3 className="reserve-discovery-shortcut-group-title">{group.title}</h3>
                        <div className="reserve-discovery-shortcut-items">
                            {group.items.map(shortcut => (
                                <Link
                                    key={shortcut.key}
                                    to={withRegion(shortcut.to, region)}
                                    onClick={shortcut.to === '/messages' ? onMessagesLinkClick : undefined}
                                    className="reserve-discovery-shortcut"
                                    aria-label={shortcut.accessibleLabel || shortcut.label}
                                >
                                    <span className="reserve-discovery-shortcut-media" aria-hidden="true">
                                        {SERVICE_DOMAIN_IMAGES[shortcut.key] ? <ServiceDomainIcon domain={shortcut.key} />
                                            : <ChoiceIllustration name={shortcut.asset} />}
                                    </span>
                                    <span>{shortcut.label}</span>
                                </Link>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </section>
    );
}

DiscoveryShortcuts.propTypes = { region: PropTypes.string };

function RecommendedStores({ region = '' }) {
    const { data, isLoading, isError, error, refetch, isFetching } = useQuery(ratedStoresQuery(region));
    const stores = storeContent(data);
    const blockingError = isBlockingListReadError(error, stores);
    const refreshFailure = isError && !blockingError
        ? <DataState compact state="error" role="status" aria-live="polite"
            title="최신 정보를 불러오지 못했어요." error={error} onRetry={refetch} retrying={isFetching} /> : null;

    // 목록 로딩은 output의 기본 status 역할을 사용한다.
    const renderStores = () => {
        if (isLoading) {
            return (
                <output className="reserve-discovery-store-list reserve-store-list-rows" aria-label="추천 가게를 불러오는 중" aria-busy="true">
                    <StoreListRowSkeleton count={HOME_STORE_LIMIT} />
                </output>
            );
        }
        if (blockingError) {
            return (
                <DataState state="error" kind="store" subject="추천 가게" error={error}
                    title="추천 가게를 불러오지 못했어요." onRetry={refetch} retrying={isFetching} compact />
            );
        }
        if (stores.length === 0) {
            return (
                <><div className="reserve-discovery-empty">
                    <DataState state="empty" kind="store" title={region ? '이 지역에 등록된 가게가 없어요.' : '아직 추천할 가게가 없어요.'} />
                </div>{refreshFailure}</>
            );
        }
        return (
            <><ul className="reserve-discovery-store-list reserve-store-list-rows">
                {stores.map(store => (
                    <li key={store.id}><StoreListRow store={store} /></li>
                ))}
            </ul>{refreshFailure}</>
        );
    };

    return (
        <section className="reserve-discovery-recommended" aria-labelledby="home-recommended-title">
            <SectionHeading
                title={<span id="home-recommended-title">이런 곳은 어때요?</span>}
                action={<Link to={withRegion('/stores?sort=rating', region)} className="reserve-discovery-more reserve-text-link">전체 보기 <ArrowRightOutlined aria-hidden="true" /></Link>}
            />
            {renderStores()}
        </section>
    );
}

RecommendedStores.propTypes = { region: PropTypes.string };

function RegionalBest({ region = '' }) {
    const reducedMotion = useReducedMotion();
    const preview = useContext(DiscoveryPreviewContext);
    const queryClient = useQueryClient();
    const sectionRef = useRef(null);
    const viewport = useRef(null);
    const suppressClickUntil = useRef(0);
    const [neighbor, setNeighbor] = useState(null);
    const [ready, setReady] = useState(() => typeof IntersectionObserver !== 'function');
    const [selection, setSelection] = useState({ province: '', direction: 'right' });
    const regions = useQuery({
        queryKey: storeKeys.regions(), queryFn: storeService.getRegions, enabled: ready, staleTime: 180_000,
    });
    const { available, options } = useMemo(() => {
        const groups = Array.isArray(regions.data) ? regions.data : [];
        const available = new Map(groups.filter(group => group?.count > 0).map(group => [group.name, group.count]));
        return { available, options: REGIONAL_OPTIONS.filter(value => available.has(value)) };
    }, [regions.data]);
    const homeProvince = region.split(' ', 1)[0];
    const province = options.includes(selection.province) ? selection.province : options.includes(homeProvince) ? homeProvince : options[0] ?? '';
    // 시도가 정해지기 전에는 추천 목록과 같은 전국 쿼리를 중복 구독하지 않아요.
    const regionalStores = useQuery({
        ...ratedStoresQuery(province), enabled: ready && Boolean(province), subscribed: Boolean(province),
    });
    const { data, isFetching, error, refetch } = regionalStores;
    const stores = province ? storeContent(data) : [];

    useEffect(() => {
        if (ready) return undefined;
        const section = sectionRef.current;
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) setReady(true);
        }, { rootMargin: `${REGIONAL_LOAD_MARGIN}px 0px` });
        observer.observe(section);

        // 화면 복귀나 주소창 변화로 교차 알림을 놓쳐도 실제로 보이는 목록은 조회해요.
        let frame;
        const checkPosition = () => {
            if (frame != null || document.hidden) return;
            frame = window.requestAnimationFrame(() => {
                frame = undefined;
                const rect = section.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth
                    && rect.bottom > -REGIONAL_LOAD_MARGIN && rect.top < window.innerHeight + REGIONAL_LOAD_MARGIN) {
                    setReady(true);
                }
            });
        };
        checkPosition();
        window.addEventListener('scroll', checkPosition, { passive: true });
        window.addEventListener('resize', checkPosition);
        window.addEventListener('pageshow', checkPosition);
        document.addEventListener('visibilitychange', checkPosition);
        return () => {
            observer.disconnect();
            if (frame != null) window.cancelAnimationFrame(frame);
            window.removeEventListener('scroll', checkPosition);
            window.removeEventListener('resize', checkPosition);
            window.removeEventListener('pageshow', checkPosition);
            document.removeEventListener('visibilitychange', checkPosition);
        };
    }, [ready]);

    const selectProvince = useCallback((next, settled = false) => {
        setReady(true);
        setNeighbor(null);
        if (next === province) return;
        setSelection({ province: next, settled, direction: options.indexOf(next) < options.indexOf(province) ? 'left' : 'right' });
    }, [options, province]);

    // 탭 본문이 지연 마운트되므로 실제 목록이 붙고 떨어지는 시점에 연결해요.
    const attachTrack = useCallback(content => {
        if (preview || !province || !content || options.length < 2) return undefined;
        const nav = content.closest('.reserve-discovery-regional-tabs');
        return bindDiscoverySwipe({
            regional: true, content, nav, items: options, index: options.indexOf(province),
            viewport, suppressClickUntil, select: selectProvince,
            tab: i => nav?.querySelectorAll('[role="tab"]')[i],
            preview: next => setNeighbor(next && { ...next, options, province }),
        });
    }, [options, preview, province, selectProvince]);

    const waiting = query => query.isLoading || (!ready && query.isPending);
    const loading = waiting(regions) || (province && waiting(regionalStores));
    const skeleton = name => <output className="reserve-discovery-store-list reserve-store-list-rows" aria-label="지역별 가게를 불러오는 중" aria-busy="true">
        <StoreListRowSkeleton count={Math.min(available.get(name) ?? HOME_STORE_LIMIT, HOME_STORE_LIMIT)} pageLoading={false} />
    </output>;
    const rows = (name, items) => <ul className="reserve-discovery-store-list reserve-store-list-rows" aria-label={`${name} 가게`}>
        {items.map(store => <li key={store.id}><StoreListRow store={store} /></li>)}
    </ul>;
    // 이동을 확정하기 전에는 옆 지역을 새로 조회하지 않아요.
    const adjacent = neighbor?.options === options && neighbor.province === province ? neighbor.destination : null;
    const cached = adjacent && storeContent(queryClient.getQueryData(ratedStoresQuery(adjacent).queryKey));
    let results;
    if (loading) {
        results = skeleton(province);
    } else if (regions.isError && !regions.data) {
        results = <DataState state="error" kind="store" subject="지역 정보" error={regions.error}
            onRetry={regions.refetch} retrying={regions.isFetching} compact />;
    } else if (isBlockingListReadError(error, stores)) {
        results = <DataState state="error" kind="store" subject="지역별 가게" error={error} onRetry={refetch} retrying={isFetching} compact />;
    } else if (stores.length === 0) {
        results = <DataState state="empty" kind="store" title="아직 보여드릴 지역별 가게가 없어요." compact />;
    } else {
        results = <>
            {rows(province, stores)}
            {error && <DataState compact state="error" role="status" aria-live="polite"
                title="최신 정보를 불러오지 못했어요." error={error} onRetry={refetch} retrying={isFetching} />}
        </>;
    }

    const panel = <div className="reserve-discovery-regional-results">
        <div ref={attachTrack} className="reserve-discovery-regional-track" data-discovery-swipe-ignore="true">
            <AnimatedContent motionKey={province} animateOnMount={Boolean(selection.province) && !selection.settled}
                direction={selection.direction} duration={150}>
                {results}
            </AnimatedContent>
            {adjacent && <div ref={viewport} className="reserve-discovery-regional-neighbor" inert aria-hidden="true"
                data-discovery-swipe-neighbor={neighbor.side}>
                <DiscoveryPreviewContext.Provider value={true}>
                    {cached.length ? rows(adjacent, cached) : skeleton(adjacent)}
                </DiscoveryPreviewContext.Provider>
            </div>}
        </div>
    </div>;

    return <section ref={sectionRef} className="reserve-discovery-regional" aria-labelledby="home-regional-title">
        <SectionHeading title={<span id="home-regional-title">지역별 BEST</span>} />
        {options.length > 0 ? <Tabs className="reserve-discovery-regional-tabs" activeKey={province}
            onChange={selectProvince} animated={{ inkBar: !reducedMotion && !selection.settled, tabPane: false }}
            items={options.map(key => ({ key, label: key, children: key === province ? panel : null }))} /> : panel}
    </section>;
}

RegionalBest.propTypes = { region: PropTypes.string };

export default function Home() {
    const preview = useContext(DiscoveryPreviewContext);
    useDocumentTitle(null);
    const navigate = useNavigate();
    const user = useAuthStore(state => state.user);
    const setLiveLocation = useLocationStore(state => state.setLiveLocation);
    const [homeParams, setHomeParams] = useSearchParams();
    const [region, rememberRegion] = useDiscoveryRegion(homeParams);
    useListQueryNormalization(homeParams, { region });
    const [regionMounted, setRegionMounted] = useState(false);
    const [regionOpen, setRegionOpen] = useState(false);
    const [seasonEffectEnabled] = useSeasonEffectPreference();

    const openRegion = () => {
        // 첫 사용 전에는 지역 사진 캐시를 읽지 않고, 이후에는 닫힘 모션을 유지해요.
        setRegionMounted(true);
        setRegionOpen(true);
    };

    const applyRegion = nextRegion => {
        if (!rememberRegion(nextRegion)) return;
        setHomeParams(prev => {
            const next = new URLSearchParams(prev);
            next.set('region', nextRegion || 'all');
            return next;
        });
        setRegionOpen(false);
    };

    const { sortByDistance: handleCurrentLocation, locating } = useDistanceSort(user, setLiveLocation, ({ sort, distanceKey }) => {
        const params = new URLSearchParams({ sort, region: region || 'all' });
        params.set('view', resolveViewMode('/stores', params, 'cards'));
        navigate('/stores?' + normalizeListQueryParams('/stores', params, distanceKey), { state: { distanceKey } });
    });

    useEffect(() => { if (!preview) window.scrollTo(0, 0); }, [preview]);

    return (
        <div className="reserve-discovery-home" data-home-content="true">
            {!preview && seasonEffectEnabled && getSeasonEffect() && <Suspense fallback={null}>
                <SeasonalPreview />
            </Suspense>}
            <h1 className="reserve-discovery-visually-hidden">RESERVE — 가게를 찾고 예약하세요</h1>
            <div className="reserve-discovery-location">
                <button type="button" className="reserve-discovery-location-link"
                    aria-haspopup="dialog" aria-expanded={regionOpen} onClick={openRegion}>
                    <EnvironmentOutlined aria-hidden="true" />
                    <strong>{region ? formatRegionLabel(region) : '전체 지역'}</strong>
                    <DownOutlined className="reserve-filter-menu-chevron" aria-hidden="true" />
                </button>
                <button
                    type="button"
                    className="reserve-discovery-current-location reserve-text-link"
                    onClick={handleCurrentLocation}
                    disabled={locating}
                    aria-busy={locating}
                >
                    {locating ? '위치 확인 중' : '현재 위치로'}
                </button>
            </div>
            <FeaturedCarousel region={region} />
            <DiscoveryShortcuts region={region} />
            <RecommendedStores region={region} />
            <RegionalBest region={region} />
            {regionMounted && <Suspense fallback={null}>
                <RegionSheet open={regionOpen} value={region} onClose={() => setRegionOpen(false)} onApply={applyRegion} />
            </Suspense>}
        </div>
    );
}
