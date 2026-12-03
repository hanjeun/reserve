import PropTypes from 'prop-types';
import { PageTitle, PageDescription } from '../../components/common/PageTypography';
import { useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { DataState, FilterMenu, FilterToolbar, PageContainer, StoreCardSkeleton } from '../../components/common';
import AnimatedContent from '../../components/common/AnimatedContent';
import ListingContent from '../../components/common/ListingContent';
import TextLink from '../../components/common/TextLink';
import LikedContentList from '../../components/feed/LikedContentList';
import FavoriteProfiles from '../../components/feed/ProfileFavorites';
import { useFeedInteractions } from '../../hooks/feedInteractionQueries';
import { StoreCard } from '../../components/store';
import StoreListViewToggle from '../../components/store/StoreListViewToggle';
import StoreListRow from '../../components/store/StoreListRow';
import StoreListRowSkeleton from '../../components/store/StoreListRowSkeleton';
import Bone from '../../components/common/Bone';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useViewModeParam from '../../hooks/useViewModeParam';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import useLiveUpdatesStatus from '../../hooks/useLiveUpdatesStatus';
import { isBlockingListReadError, queryErrorStatus } from '../../hooks/liveUpdateQueries';
import { favoriteKeys } from '../../hooks/queryKeys';
import favoriteService from '../../services/favoriteService';

// 고정 그리드의 열 수는 공통 목록 규칙을 따른다.

export const FavoriteListing = ({ embedded = false }) => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [view, setView] = useViewModeParam(searchParams, 'cards');
    const interactions = useFeedInteractions();
    const showPeople = interactions.data?.enabled === true;
    const kinds = [{ value: 'all', label: '전체 좋아요' }, { value: 'stores', label: '가게' }, { value: 'posts', label: '게시물' },
        { value: 'news', label: '가게 소식' }, { value: 'comments', label: '댓글' }, ...(showPeople ? [{ value: 'people', label: '사람' }] : [])];
    const kind = kinds.some(item => item.value === searchParams.get('kind')) ? searchParams.get('kind') : 'all';
    const hasContentLikes = interactions.data?.enabled === true || interactions.data?.newsEnabled === true;
    const showStores = !hasContentLikes || kind === 'all' || kind === 'stores';
    const client = useQueryClient();
    const resultClassName = view === 'list' ? 'reserve-store-list-rows' : 'rsv-fav-grid';
    const ResultSkeleton = view === 'list' ? StoreListRowSkeleton : StoreCardSkeleton;

    const { data, isLoading: loading, isFetching, error, refetch } = useQuery({
        queryKey: favoriteKeys.my(),
        queryFn: async () => {
            const items = await favoriteService.getMyFavorites();
            return items || [];
        },
    });
    const accessDenied = [401, 403].includes(queryErrorStatus(error));
    const hasData = data !== undefined && !accessDenied;
    const favorites = accessDenied ? [] : data || [];
    const blockingError = isBlockingListReadError(error, favorites);
    // 자동 재조회는 기존 카드와 도구줄을 유지한다. 첫 조회에만 골격을 사용한다.
    const refetching = isFetching && !loading;
    const listRef = useRef(null);
    useListRefreshAnchor(listRef, JSON.stringify([kind, view]), showStores && isFetching, hasData ? favorites : null);
    const live = useLiveUpdatesStatus();
    const requiredDomains = ['FAVORITE', ...(showStores ? ['STORE', 'REVIEW'] : [])];
    if (hasContentLikes && kind !== 'stores') {
        requiredDomains.push('LIKE');
        if (kind === 'all' || kind === 'posts') requiredDomains.push('FEED');
        if (kind === 'all' || kind === 'news') requiredDomains.push('NEWS');
        if (kind === 'all' || kind === 'comments') requiredDomains.push('COMMENT');
    }
    const autoRefreshDomain = requiredDomains.every(domain => live.domains.includes(domain)) ? 'FAVORITE' : undefined;
    // FavoriteDto → StoreCard가 기대하는 store 형태로 변환
    const toStoreShape = (fav) => ({
        id:          fav.storeId,
        publicId:    fav.storePublicId,
        name:        fav.storeName,
        category:    fav.storeCategory,
        mainImageUrl: fav.storeMainImageUrl,
        squareListImage: fav.squareListImage,
        verifiedBusiness: fav.verifiedBusiness,
        rating:      fav.storeRating   ?? 0,
        reviewCount: fav.storeReviewCount ?? 0,
    });

    const headerMessage = () => {
        if (loading) return '즐겨찾기를 불러오는 중이에요.';
        if (blockingError) return '즐겨찾기 목록을 확인하지 못했어요.';
        if (favorites.length > 0) return `총 ${favorites.length}개의 가게를 즐겨찾기했어요.`;
        return '마음에 드는 가게를 즐겨찾기에 추가해보세요.';
    };

    // 첫 조회만 고정 개수의 골격을 쓰고 오류 재시도는 DataState에서 표시한다.

    const renderContent = () => {
        if (loading) {
            return (
                <output className={resultClassName} aria-label="즐겨찾기를 불러오는 중">
                    <div style={{ display: 'contents' }} aria-hidden="true"><ResultSkeleton count={8} /></div>
                </output>
            );
        }
        if (blockingError) {
            return (
                <DataState state="error" kind="favorite" subject="즐겨찾기 목록" error={error}
                    onRetry={refetch} retrying={isFetching} />
            );
        }
        if (favorites.length === 0) {
            return <DataState state="empty" kind="favorite" title="아직 즐겨찾기한 가게가 없어요."
                action={<TextLink to="/stores">가게 둘러보기</TextLink>} />;
        }
        return (
            <>
                <div className={resultClassName}>
                    {favorites.map(fav => view === 'list' ? (
                        <StoreListRow key={fav.id} store={toStoreShape(fav)} />
                    ) : (
                        <div key={fav.id} style={{ breakInside: 'avoid', marginBottom: 24 }}>
                            <StoreCard store={toStoreShape(fav)} />
                        </div>
                    ))}
                </div>
            </>
        );
    };

    const Container = embedded ? 'section' : PageContainer;
    return (
        <Container {...(embedded ? { 'aria-label': '찜' } : { size: 'xl', paddingTop: '40px' })} aria-busy={isFetching}>
            {!embedded && <div className="reserve-listing-heading">
                <PageTitle loading={loading} style={styles.title}>좋아요</PageTitle>
                <PageDescription loading={loading}>
                    {hasContentLikes ? '좋아요한 항목을 한곳에서 볼 수 있어요.' : headerMessage()}
                </PageDescription>
            </div>}

            <FilterToolbar onReload={() => Promise.all([refetch(), client.invalidateQueries({ queryKey: ['feed', 'interactions', 'mine'] }),
                client.invalidateQueries({ queryKey: ['feed', 'profile-favorites'] })])}
                autoRefreshDomain={autoRefreshDomain}
                loading={showStores && (loading || refetching)} initialLoading={showStores && loading}
                extraSkeleton={<Bone width={44} height={44} borderRadius={10} />}
                extra={showStores || hasContentLikes ? <div className="reserve-favorites-toolbar">
                    <StoreListViewToggle view={view} onChange={setView} disabled={showStores && loading} />
                    {hasContentLikes && <FilterMenu appearance="plain" value={kind} options={kinds} aria-label="좋아요 종류"
                        onChange={value => setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('kind', value); return next; })} />}
                </div> : undefined} />

            {/* 콘텐츠 상태에 따라 목록과 조회 안내를 표시한다. */}
            <AnimatedContent className="reserve-favorites-results" motionKey={JSON.stringify([kind, view])}>
                {showStores && <section ref={listRef} className="reserve-liked-section reserve-liked-section--listing" aria-label="좋아요한 가게">
                    {hasContentLikes && <h2>가게</h2>}
                    <ListingContent notice={error && !blockingError && <DataState state="error" kind="favorite" subject="즐겨찾기 목록" error={error}
                        title="최신 즐겨찾기를 확인하지 못해 이전 목록을 보여드리고 있어요."
                        onRetry={refetch} retrying={isFetching} compact />}>{renderContent()}</ListingContent>
                </section>}
                {showPeople && (kind === 'all' || kind === 'people') && <FavoriteProfiles view={view} showEmpty={kind === 'people'} />}
                {hasContentLikes && kind !== 'stores' && kind !== 'people' && <section className="reserve-liked-section" aria-label="좋아요한 게시물과 소식">
                    {kind === 'all' && <h2>게시물 · 가게 소식 · 댓글</h2>}
                    <LikedContentList view={view} type={kind === 'posts' ? 'POST' : kind === 'news' ? 'NEWS' : kind === 'comments' ? 'COMMENT' : 'ALL'} />
                </section>}
            </AnimatedContent>
        </Container>
    );
};

const styles = {
    title:  { margin: '0 0 8px', },
};

FavoriteListing.propTypes = { embedded: PropTypes.bool };
export default function MyFavorites() {
    useDocumentTitle('좋아요');
    return <FavoriteListing />;
}
