import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Benefits from './Benefits';
import { finishModalClose } from '../../test/finishModalClose';
import BenefitDetail from './BenefitDetail';
import benefitService from '../../services/benefitService';
import { BENEFIT_IMAGE_FALLBACK, getBenefitImageUrl } from './benefitPresentation';
import { feedKeys } from '../../hooks/feedQueries';
import { storeNewsKeys } from '../../hooks/storeNewsQueries';
import storeNewsService from '../../services/storeNewsService';

vi.mock('../../services/benefitService', () => ({ default: { getList: vi.fn(), getDetail: vi.fn() } }));
const item = { id: 1, publicId: '00000000-0000-4000-8000-000000000001', storeId: 12, storePublicId: '00000000-0000-4000-8000-000000000012', storeName: '가게 이름', title: '신메뉴 안내', excerpt: '가게의 새 소식', content: '<img src=x onerror="window.hacked=true">\n<script>alert(1)</script>', mainImageUrl: 'https://tracker.example/photo.png', createdAt: '2026-09-13T10:00:00' };
const StoreRouteProbe = () => {
    const location = useLocation();
    return <output data-testid="store-route">{location.pathname}{location.search}</output>;
};
const renderPage = (path = '/benefits') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(feedKeys.config(), { enabled: false });
    client.setQueryData(storeNewsKeys.config(), { enabled: false, benefitApprovalEnabled: true });
    return { ...render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path="/benefits" element={<Benefits />} /><Route path="/benefits/:id" element={<BenefitDetail />} /><Route path="/stores" element={<StoreRouteProbe />} /></Routes></MemoryRouter></QueryClientProvider>), client };
};

describe('public store news and benefit guidance', () => {
    beforeEach(() => { vi.clearAllMocks(); window.scrollTo = vi.fn(); });
    it('공유 주소의 검색어와 페이지가 잘못돼도 잘린 검색어나 다른 페이지를 먼저 조회하지 않아요', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 30 } });
        renderPage('/benefits?page=0x2&keyword=' + '가'.repeat(101));
        await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        expect(benefitService.getList).toHaveBeenCalledTimes(1);
        expect(benefitService.getList.mock.calls[0][0]).toMatchObject({ page: 0, period: 'ONGOING' });
        expect(benefitService.getList.mock.calls[0][0]).not.toHaveProperty('keyword');
    });
    it('loads the list thumbnail and retries with the original only if the thumbnail fails', async () => {
        benefitService.getList.mockResolvedValue({ content: [{ ...item, images: [{ id: 1,
            url: '/api/store-news/media/1', width: 1200, height: 600 }] }] });
        renderPage();
        const row = await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        const photo = row.querySelector('img.reserve-benefit-thumbnail');
        expect(photo.getAttribute('src')).toMatch(/\/store-news\/media\/1\?size=thumbnail$/);
        fireEvent.error(photo);
        expect(photo.getAttribute('src')).toMatch(/\/store-news\/media\/1$/);
    });
    it('혜택 필터에 일치하는 소식이 없을 때 전체 소식이 없다고 표시하지 않아요', async () => {
        benefitService.getList.mockResolvedValue({ content: [], page: { totalElements: 0 } });
        renderPage('/benefits?newsType=BENEFIT&period=ALL');
        expect(await screen.findByText('조건에 맞는 소식이 없어요.')).toBeVisible();
        expect(screen.queryByText('아직 등록된 가게 소식이 없어요.')).toBeNull();
        expect(screen.getByRole('button', { name: '가게 소식 필터' })).toBeEnabled();
    });
    it('소식 기간이 바뀌면 기존 행을 가리고 결과 자리에서만 조회를 기다린다', async () => {
        let complete;
        benefitService.getList.mockResolvedValueOnce({ content: [item] })
            .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
        renderPage();
        await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        const period = screen.getByRole('button', { name: '가게 소식 필터' });
        period.focus();
        fireEvent.click(period);
        fireEvent.click(await screen.findByRole('radio', { name: '전체 기간' }));
        fireEvent.click(screen.getByRole('radio', { name: '공지' }));
        expect(benefitService.getList).toHaveBeenCalledTimes(1);
        const dialog = screen.getByRole('dialog', { name: '필터' });
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        await waitFor(() => expect(complete).toBeTypeOf('function'));
        expect(benefitService.getList).toHaveBeenCalledTimes(2);
        expect(benefitService.getList.mock.calls[1][0]).toMatchObject({ newsType: 'NOTICE', period: 'ALL', page: 0 });
        expect(screen.getByRole('button', { name: '가게 소식 필터' })).toBe(period);
        await finishModalClose(dialog);
        await waitFor(() => expect(period).toHaveFocus());
        expect(screen.queryByText('신메뉴 안내')).toBeNull();
        expect(document.querySelector('.reserve-benefit-row--skeleton')).toBeInTheDocument();
        await act(async () => complete({ content: [{ ...item, title: '전체 기간 소식' }] }));
        expect(await screen.findByText('전체 기간 소식')).toBeInTheDocument();
    });

    it('hides a cached list failure after approval is disabled while retaining policy retry feedback', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 1 } });
        const { client, unmount } = renderPage();
        await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        benefitService.getList.mockRejectedValue({ status: 503 });
        await act(async () => { await client.invalidateQueries({ queryKey: ['public-promotions', 'list'] }); });
        await screen.findByRole('alert');
        act(() => client.setQueryData(storeNewsKeys.config(), { enabled: false, benefitApprovalEnabled: false }));
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
        expect(screen.getByText('관리자 승인형 혜택을 준비하고 있어요.')).toBeInTheDocument();
        const config = vi.spyOn(storeNewsService, 'config').mockRejectedValue({ status: 503 });
        await act(async () => { await client.invalidateQueries({ queryKey: storeNewsKeys.config() }); });
        expect(await screen.findByRole('alert')).toHaveTextContent('혜택 상태를 갱신하지 못했어요.');
        const calls = benefitService.getList.mock.calls.length;
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(benefitService.getList).toHaveBeenCalledTimes(calls);
        unmount(); client.clear(); config.mockRestore();
    });
    it('surfaces a cached policy failure once and retries it beside usable news', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 1 } });
        const { client, unmount } = renderPage();
        await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        const config = vi.spyOn(storeNewsService, 'config').mockRejectedValueOnce({ status: 503 })
            .mockResolvedValue({ enabled: false, benefitApprovalEnabled: true });
        await act(async () => { await client.invalidateQueries({ queryKey: storeNewsKeys.config() }); });
        expect(await screen.findByText('혜택 상태를 갱신하지 못했어요.')).toBeInTheDocument();
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        const calls = benefitService.getList.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
        expect(config).toHaveBeenCalledTimes(2);
        expect(benefitService.getList).toHaveBeenCalledTimes(calls);
        unmount(); client.clear(); config.mockRestore();
    });
    it.each([false, true])('distinguishes a failed refresh from a successful cached empty result (rows=%s)', async hasRows => {
        benefitService.getList.mockResolvedValue({ content: hasRows ? [item] : [], page: { totalElements: hasRows ? 1 : 0 } });
        const { client } = renderPage('/benefits?page=1&period=ALL');
        if (hasRows) await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        else await screen.findByText('아직 등록된 가게 소식이 없어요.');
        const period = screen.getByRole('button', { name: '가게 소식 필터' });
        benefitService.getList.mockRejectedValue(Object.assign(new Error('offline'), { status: 503 }));
        await act(() => client.invalidateQueries({ queryKey: ['public-promotions', 'list'] }));
        expect(screen.getByRole('button', { name: '가게 소식 필터' })).toBe(period);
        expect(period).toHaveAttribute('aria-description', '가게 소식 종류 모든 소식, 가게 소식 기간 전체 기간');
        if (hasRows) {
            expect(await screen.findByText('목록을 갱신하지 못했어요. 현재 내용은 유지했어요.')).toBeInTheDocument();
            expect(screen.getByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' })).toBeInTheDocument();
        } else {
            expect(await screen.findByText('가게 소식을 불러오지 못했어요.')).toBeInTheDocument();
            expect(screen.queryByText('아직 등록된 가게 소식이 없어요.')).toBeNull();
            expect(screen.queryByText('목록을 갱신하지 못했어요. 현재 내용은 유지했어요.')).toBeNull();
        }
    });
    it('shows only actual photo news banners beneath an accessible hidden benefits title', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 1 } });
        renderPage();
        const title = screen.getByRole('heading', { level: 1, name: '혜택' });
        expect(title).toHaveClass('reserve-discovery-visually-hidden');
        expect(title.querySelector('br')).toBeNull();
        const news = screen.getByRole('region', { name: '가게 소식' });
        expect(news).toHaveAttribute('id', 'benefit-news');
        expect(document.querySelector('#benefit-stores')).toBeNull();
        expect(screen.queryByRole('navigation', { name: '소식과 가게 탐색' })).toBeNull();
        expect(document.querySelector('.reserve-benefits-campaign, .reserve-benefits-campaign-art')).toBeNull();
        const link = await within(news).findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        expect(within(link).getByRole('heading', { level: 2, name: item.storeName })).toBeInTheDocument();
        expect(link.querySelector('.reserve-benefit-title-badge')).toHaveTextContent(item.title);
        expect(link.querySelector('p')).toHaveTextContent(item.excerpt);
        expect(link.querySelector('time')).toBeNull();
        expect(within(news).getAllByRole('link')).toHaveLength(1);
        expect(screen.getByText('1개 소식')).toBeInTheDocument();
        expect(screen.queryByText(/쿠폰 발급·사용 기능/)).toBeNull();
    });
    it('offers the existing general store route only from the concise genuinely empty state', async () => {
        benefitService.getList.mockResolvedValue({ content: [], page: { totalElements: 0 } });
        renderPage('/benefits?page=2&domain=SPORTS&sort=recent&storePage=3');
        await screen.findByText('아직 등록된 가게 소식이 없어요.');
        await waitFor(() => expect(benefitService.getList).toHaveBeenCalledWith({ page: 0, size: 12, newsType: undefined, period: 'ONGOING' }, expect.any(AbortSignal)));
        const link = await screen.findByRole('link', { name: '가게 둘러보기' });
        expect(link).toHaveAttribute('href', '/stores');
        expect(document.querySelector('.reserve-benefits-empty img')).toBeNull();
        fireEvent.click(link);
        expect(await screen.findByTestId('store-route')).toHaveTextContent('/stores');
        expect(benefitService.getDetail).not.toHaveBeenCalled();
    });
    it('shows skeleton until the real list resolves, then navigates to the detail', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 1 } });
        benefitService.getDetail.mockResolvedValue({ ...item, verifiedBusiness: true });
        renderPage();
        const loading = screen.getByRole('status', { name: '가게 소식을 불러오는 중' });
        expect(loading).toBeInTheDocument();
        expect(loading.parentElement.querySelectorAll('.reserve-benefit-row--skeleton')).toHaveLength(6);
        const link = await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' });
        expect(link).toHaveAttribute('href', '/benefits/00000000-0000-4000-8000-000000000001');
        fireEvent.click(link);
        expect(await screen.findByRole('heading', { name: '신메뉴 안내' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '가게 보기' })).toHaveAttribute('href', '/store/00000000-0000-4000-8000-000000000012');
        const store = screen.getByRole('link', { name: /^가게 이름/ });
        const badge = within(store).getByRole('img', { name: '인증 사업자가 운영하는 가게' });
        expect(badge.parentElement).toHaveClass('reserve-identity-name');
        expect(within(store).getByText('가게 이름').nextElementSibling).toBe(badge);
        expect(document.querySelector('.reserve-benefit-detail-content').textContent).toBe(item.content);
        expect(document.querySelector('.reserve-benefit-detail-content script, .reserve-benefit-detail-content img')).toBeNull();
        expect(screen.getByRole('img', { name: '가게 사진이 등록되지 않았어요' })).toHaveAttribute('src', BENEFIT_IMAGE_FALLBACK);
    });
    it('reads the requested page and Spring Boot nested page total', async () => {
        benefitService.getList.mockResolvedValue({ content: [item], page: { totalElements: 25 } });
        renderPage('/benefits?page=2');
        expect(await screen.findByRole('link', { name: '가게 이름 · 신메뉴 안내 소식 보기' })).toBeInTheDocument();
        expect(screen.getByText('25개 소식')).toBeInTheDocument();
        expect(benefitService.getList).toHaveBeenCalledWith({ page: 1, size: 12, newsType: undefined, period: 'ONGOING' }, expect.any(AbortSignal));
        expect(screen.getByRole('navigation', { name: '가게 소식 페이지' })).toBeInTheDocument();
    });
    it('distinguishes a genuinely empty list from a failed API and permits retry', async () => {
        benefitService.getList.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ content: [], page: { totalElements: 0 } });
        renderPage();
        expect(await screen.findByText('가게 소식을 불러오지 못했어요.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(await screen.findByText('아직 등록된 가게 소식이 없어요.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /쿠폰/ })).toBeNull();
    });
    it('rejects invalid detail IDs without sending a request', async () => {
        renderPage('/benefits/invalid');
        expect(screen.getByText('현재 공개된 가게 소식이 아니에요.')).toBeInTheDocument();
        expect(benefitService.getDetail).not.toHaveBeenCalled();
    });
    it.each(['javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'https://cdn.reserve.it.kr.evil.test/photo', '//evil.test/x', '/uploads/../admin', 'https://evil.test/photo'])('does not fetch an arbitrary image: %s', url => {
        expect(getBenefitImageUrl(url)).toBe(BENEFIT_IMAGE_FALLBACK);
    });
    it('allows only owned CDN photos and the local upload path', () => {
        expect(getBenefitImageUrl('https://cdn.reserve.it.kr/stores/photo.png')).toBe('https://cdn.reserve.it.kr/stores/photo.png');
        expect(getBenefitImageUrl('/uploads/photo.png')).toMatch(/\/uploads\/photo.png$/);
    });
});
