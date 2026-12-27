import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StoreListRow from './StoreListRow';
import { getThumbnailUrl } from '../../utils';
import adService from '../../services/adService';

const favoriteToggle = vi.hoisted(() => vi.fn());
vi.mock('../common/FavoriteButton', () => ({
    default: ({ storeId, size, appearance, preview }) => (preview
        ? <span className="favorite-preview" data-store-id={storeId} data-appearance={appearance} />
        : <button type="button" aria-label="즐겨찾기 추가" data-store-id={storeId} data-size={size} data-appearance={appearance} onClick={favoriteToggle} />
    ),
}));
vi.mock('../../services/adService', () => ({ default: { recordImpression: vi.fn() } }));

const store = {
    id: 12,
    publicId: '00000000-0000-4000-8000-000000000012',
    name: '예약 식당',
    description: '계절 재료로 준비하는 한 끼',
    category: '한식',
    mainImageUrl: '/uploads/restaurant.jpg',
    rating: 4.86,
    reviewCount: 2576,
    latitude: 37.5,
    longitude: 127,
};

function LocationProbe() {
    const location = useLocation();
    return <output aria-label="현재 경로">{location.pathname}</output>;
}

function renderRow(props = {}) {
    return render(
        <MemoryRouter initialEntries={['/stores']}>
            <StoreListRow store={store} {...props} />
            <LocationProbe />
        </MemoryRouter>,
    );
}

describe('StoreListRow', () => {
    beforeEach(() => vi.clearAllMocks());

    it('기본 목록은 사진을 지연 로딩하고 미리 준비하는 목록은 즉시 요청해요', () => {
        const row = renderRow();
        expect(row.container.querySelector('.reserve-store-list-row-photo')).toHaveAttribute('loading', 'lazy');
        row.unmount();
        const prepared = renderRow({ imageLoading: 'eager' });
        expect(prepared.container.querySelector('.reserve-store-list-row-photo')).toHaveAttribute('loading', 'eager');
    });

    it.each([
        [1200, 600, false, 'min(1200px, 100%)', 'min(600px, 50%)'],
        [300, 1200, false, 'min(300px, 25%)', 'min(1200px, 100%)'],
        [1200, 600, true, '', ''],
        [1200, 0, false, '', ''],
    ])('목록 사진 %i × %i의 로딩 영역을 원본과 정사각형 옵션에 맞춰요', (mainImageWidth, mainImageHeight, squareListImage, width, height) => {
        const { container } = renderRow({ store: { ...store, mainImageWidth, mainImageHeight, squareListImage } });
        const image = container.querySelector('.reserve-store-list-row-photo');
        expect(image).toHaveClass('reserve-loading-image');
        expect(image.style.getPropertyValue('--row-photo-width')).toBe(width);
        expect(image.style.getPropertyValue('--row-photo-height')).toBe(height);
        fireEvent.load(image);
        expect(image).not.toHaveClass('reserve-loading-image');
        expect(image.draggable).toBe(true);
    });

    it('renders an inert advertised preview without a destination, favorite action, or impression', () => {
        const { container } = renderRow({ isAdvertised: true, adId: 41, preview: true });
        expect(container.querySelector('.reserve-store-list-row')).toHaveTextContent('AD');
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        expect(container.querySelector('.reserve-store-list-row-favorite .favorite-preview')).toBeTruthy();
        expect(adService.recordImpression).not.toHaveBeenCalled();
    });

    it('orders the store information next to a stable frame for the photo', () => {
        const { container } = renderRow();
        const article = screen.getByRole('article');
        const link = screen.getByRole('link', { name: '예약 식당 상세 보기' });
        expect(article).toHaveClass('reserve-store-list-row');
        expect(link).toHaveAttribute('href', '/store/00000000-0000-4000-8000-000000000012');
        expect(link).toHaveClass('reserve-store-list-row-link');
        const image = screen.getByRole('img', { name: '예약 식당 대표 이미지' });
        expect(image.parentElement).toHaveClass('reserve-store-list-row-image');
        expect(image).toHaveAttribute('src', getThumbnailUrl(store.mainImageUrl));
        expect(image).toHaveClass('reserve-store-list-row-photo');
        expect(image).not.toHaveAttribute('width');
        expect(image).not.toHaveAttribute('height');
        expect(image).toHaveAttribute('loading', 'lazy');
        expect(image).toHaveAttribute('decoding', 'async');
        const body = container.querySelector('.reserve-store-list-row-body');
        expect([...body.children].map((child) => child.className)).toEqual([
            'reserve-store-list-row-title-line',
            'reserve-store-list-row-description',
            'reserve-store-list-row-meta',
        ]);
        expect(body.querySelector('.reserve-store-list-row-title-line .reserve-store-list-row-name')).toHaveTextContent(store.name);
        expect(screen.getByText('4.9')).toBeInTheDocument();
        expect(screen.getByText('(2,576)')).toBeInTheDocument();
        expect(screen.getByText('한식').parentElement).toHaveClass('reserve-store-identity-category');
        expect(screen.getByText('한식').closest('.reserve-store-identity-text')).toBeInTheDocument();
        expect(screen.getByText('한식').closest('.reserve-store-list-row-meta')).not.toBeNull();
        expect(container.querySelector('.reserve-store-list-row-rating svg').closest('[aria-hidden="true"]')).toBeTruthy();
    });

    it('loads a compact cover and drags the original photo address', () => {
        const original = 'https://cdn.reserve.it.kr/users/7/stores/12/thumbnails/00000000-0000-4000-8000-000000000012.cover-v2.jpg';
        renderRow({ store: { ...store, mainImageUrl: original } });
        const image = screen.getByRole('img', { name: '예약 식당 대표 이미지' });
        expect(image).toHaveAttribute('src', original + '.512');
        const setData = vi.fn();
        fireEvent.dragStart(image, { dataTransfer: { setData } });
        expect(setData.mock.calls).toEqual([['text/uri-list', original], ['text/plain', original]]);
    });

    it('keeps the native favorite button outside the details link and does not navigate when favoriting', async () => {
        const user = userEvent.setup();
        renderRow();
        const link = screen.getByRole('link', { name: '예약 식당 상세 보기' });
        const favorite = screen.getByRole('button', { name: '즐겨찾기 추가' });
        expect(link.contains(favorite)).toBe(false);
        expect(favorite.parentElement).toHaveClass('reserve-store-list-row-favorite');
        expect(favorite).toHaveAttribute('data-store-id', '12');
        expect(favorite).not.toHaveAttribute('data-size');
        expect(favorite).toHaveAttribute('data-appearance', 'plain');
        await user.click(favorite);
        expect(favoriteToggle).toHaveBeenCalledOnce();
        expect(screen.getByRole('status', { name: '현재 경로' })).toHaveTextContent('/stores');
        await user.click(link);
        expect(screen.getByRole('status', { name: '현재 경로' })).toHaveTextContent('/store/00000000-0000-4000-8000-000000000012');
    });

    it('offers distinct keyboard targets for details and favorites', async () => {
        const user = userEvent.setup();
        renderRow();
        await user.tab();
        expect(screen.getByRole('link', { name: '예약 식당 상세 보기' })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('button', { name: '즐겨찾기 추가' })).toHaveFocus();
    });

    it('uses existing image fallback for missing images and switches a failed image only once', () => {
        const { rerender } = renderRow({ store: { ...store, mainImageUrl: null } });
        const image = screen.getByRole('img', { name: '예약 식당 대표 이미지' });
        expect(image).toHaveAttribute('src', getThumbnailUrl());
        rerender(<MemoryRouter><StoreListRow store={store} /></MemoryRouter>);
        const loadedImage = screen.getByRole('img', { name: '예약 식당 대표 이미지' });
        expect(loadedImage).toHaveAttribute('src', getThumbnailUrl(store.mainImageUrl));
        fireEvent.error(loadedImage);
        expect(loadedImage).toHaveAttribute('src', getThumbnailUrl());
        const setter = vi.spyOn(loadedImage, 'src', 'set');
        fireEvent.error(loadedImage);
        expect(setter).not.toHaveBeenCalled();
        setter.mockRestore();
    });

    it('does not invent a description and uses neutral name/category fallbacks', () => {
        const { container } = renderRow({ store: { id: 'draft' } });
        expect(screen.queryByRole('link', { name: '가게 상세 보기' })).not.toBeInTheDocument();
        expect(screen.getByText('기타')).toBeInTheDocument();
        expect(screen.getByText('0.0')).toBeInTheDocument();
        expect(screen.getByText('(0)')).toBeInTheDocument();
        expect(container.querySelector('.reserve-store-list-row-description')).toBeNull();
        expect(container.querySelector('.reserve-store-identity-text')).toHaveTextContent('기타');
    });

    it('formats valid API number strings without displaying a fictitious zero rating', () => {
        renderRow({ store: { ...store, rating: '4.7', reviewCount: '1200' } });
        expect(screen.getByText('4.7')).toBeInTheDocument();
        expect(screen.getByText('(1,200)')).toBeInTheDocument();
        expect(screen.queryByText('아직 리뷰가 없어요')).toBeNull();
    });

    it.each([
        { rating: 0, reviewCount: 0, count: 0 },
        { rating: 4.5, reviewCount: 0, count: 0 },
        { rating: undefined, reviewCount: 3, count: 3 },
        { rating: null, reviewCount: 3, count: 3 },
        { rating: '', reviewCount: 3, count: 3 },
        { rating: ' ', reviewCount: 3, count: 3 },
        { rating: 'invalid', reviewCount: 3, count: 3 },
        { rating: Infinity, reviewCount: 3, count: 3 },
        { rating: -1, reviewCount: 3, count: 3 },
        { rating: 6, reviewCount: 3, count: 3 },
        { rating: 4.5, reviewCount: -3, count: 0 },
        { rating: 4.5, reviewCount: 1.5, count: 0 },
    ])('shows a safe numeric summary for absent or invalid rating/count data: %j', (values) => {
        const { container } = renderRow({ store: { ...store, ...values } });
        expect(screen.getByText('0.0')).toBeInTheDocument();
        expect(screen.getByText(`(${values.count})`)).toBeInTheDocument();
        expect(container.querySelector('.reserve-store-list-row-rating')).not.toBeNull();
        expect(screen.queryByText('아직 리뷰가 없어요')).toBeNull();
        expect(screen.queryByText('NaN')).toBeNull();
    });

    it('shows the nearby icon beside the category for a supplied location', () => {
        const { container } = renderRow({ userLocation: { latitude: 37.5, longitude: 127 } });
        expect(screen.getByRole('img', { name: '우리동네' }).parentElement).toHaveClass('reserve-store-identity-text');
        expect(screen.queryByText('우리동네')).not.toBeInTheDocument();
        expect(container.querySelector('.reserve-store-identity-text').parentElement).toHaveClass('reserve-store-list-row-meta');
        expect(container.querySelector('.reserve-store-list-row-title-line')).not.toHaveTextContent('우리동네');
        expect(container.querySelector('.reserve-store-list-row-body')).toHaveClass('reserve-store-list-row-body');
    });

    it('uses the compact cover and tries the original once if the derivative is missing', () => {
        const original = 'https://cdn.reserve.it.kr/users/7/stores/12/thumbnails/00000000-0000-4000-8000-000000000123.cover-v2.png';
        renderRow({ store: { ...store, mainImageUrl: original } });
        const image = screen.getByRole('img', { name: '예약 식당 대표 이미지' });
        expect(image).toHaveAttribute('src', original + '.512');
        fireEvent.error(image);
        expect(image).toHaveAttribute('src', original);
        fireEvent.error(image);
        expect(image).toHaveAttribute('src', getThumbnailUrl());
    });

    it('uses the full original when the old compact cover was square cropped', () => {
        const original = 'https://cdn.reserve.it.kr/users/7/stores/12/thumbnails/00000000-0000-4000-8000-000000000123.cover-v1.png';
        renderRow({ store: { ...store, mainImageUrl: original } });
        expect(screen.getByRole('img', { name: '예약 식당 대표 이미지' })).toHaveAttribute('src', original);
    });

    it.each([
        { userLocation: undefined },
        { userLocation: { latitude: 37.5, longitude: 127 }, store: { ...store, nearbyRadiusKm: 0 } },
        { userLocation: { latitude: 35, longitude: 127 } },
    ])('does not show a nearby icon without an eligible saved location', (props) => {
        renderRow(props);
        expect(screen.queryByRole('img', { name: '우리동네' })).toBeNull();
    });

    it('keeps advertised text and the nearby icon together without changing impression accounting', () => {
        const props = { store, userLocation: { latitude: 37.5, longitude: 127 }, isAdvertised: true, adId: 41 };
        const { rerender } = renderRow(props);
        // 화면에는 AD, 화면 낭독기에는 '광고' (AdMark)
        const adMark = screen.getByText('AD').parentElement;
        expect(adMark).toHaveClass('reserve-ad-mark');
        expect(screen.getByText('광고')).toHaveClass('reserve-sr-only');
        expect(screen.getByRole('img', { name: '우리동네' })).toBeInTheDocument();
        expect(adMark.parentElement).toHaveClass('reserve-store-identity-text');
        expect(adMark.parentElement).toHaveTextContent('한식AD광고');
        expect(adMark.parentElement.parentElement).toHaveClass('reserve-store-list-row-meta');
        expect(adService.recordImpression).toHaveBeenCalledExactlyOnceWith(41);
        rerender(<MemoryRouter><StoreListRow {...props} store={{ ...store, name: '이름 수정' }} /></MemoryRouter>);
        expect(adService.recordImpression).toHaveBeenCalledTimes(1);
        rerender(<MemoryRouter><StoreListRow {...props} adId={42} /></MemoryRouter>);
        expect(adService.recordImpression).toHaveBeenCalledTimes(2);
        expect(adService.recordImpression).toHaveBeenLastCalledWith(42);
    });

    it.each([
        { isAdvertised: false, adId: 41 },
        { isAdvertised: true, adId: undefined },
    ])('does not record impressions without both advertisement status and id', (props) => {
        renderRow(props);
        expect(adService.recordImpression).not.toHaveBeenCalled();
    });
});
