import React, { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StoreNewsTab from './StoreNewsTab';
import ChatIntroTab from './ChatIntroTab';
import businessTabSearch from '../../pages/business/businessTabQuery';
import { adminTabSearch } from '../../pages/admin/adminTabQuery';

const state = vi.hoisted(() => ({ config: {}, stores: {}, list: {}, intro: {}, useParams: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({
    useQuery: ({ queryKey: key }) => key[1] === 'config' ? state.config : key[1] === 'stores' ? state.stores : state.list,
    keepPreviousData: data => data,
    useMutation: () => ({ isPending: false }),
    useQueryClient: () => ({}),
}));
vi.mock('../../hooks', () => ({
    useWindowWidth: () => 1200,
    useMyStores: () => ({ stores: state.stores.data, error: state.stores.error, loading: false, refetch: state.stores.refetch }),
    useQueryParamsState: defaults => [defaults, vi.fn()],
}));
vi.mock('../../hooks/useChatIntro', () => ({ default: () => state.intro }));
vi.mock('../../hooks/useQueryParamState', () => ({ default: state.useParams }));
vi.mock('../../hooks/useStoreNewsEvents', () => ({ default: () => {} }));
vi.mock('../../hooks/useListRefreshAnchor', () => ({ default: () => {} }));
vi.mock('../../hooks/useLiveUpdatesStatus', () => ({ default: () => ({ domains: ['NEWS'] }) }));
vi.mock('../../hooks/useWorkspaceAction', () => ({ default: () => action => action() }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: {}, confirm: vi.fn() }) }));
vi.mock('../../store/useAuthStore', () => ({ default: selector => selector({ user: { id: 7, role: 'BUSINESS' } }) }));
vi.mock('../common', async () => ({
    DataState: (await import('../common/DataState')).default,
    Button: ({ children }) => <button>{children}</button>,
    FilterToolbar: () => null,
    FormModal: () => null,
    RefreshButton: () => null,
}));
vi.mock('../common/AnimatedContent', () => ({ default: ({ children }) => children }));
vi.mock('../common/Pagination', () => ({ default: () => null }));
vi.mock('../store-news/StoreNewsEditor', () => ({ default: () => null }));
vi.mock('../store-news/StoreNewsPresentation', () => ({ BenefitDetailContent: () => null, StoreNewsMetadata: () => null }));
vi.mock('../store-news/StoreNewsActions', () => ({
    StoreNewsWriteAction: () => <button type="button" aria-label="가게 소식 작성" />,
}));
vi.mock('../chat/ChatIntroEditor', () => ({ default: () => <div>합성 채팅 설정</div> }));

const failure = { status: 503 };
const query = (data, error = null) => ({ data, error, isError: Boolean(error), isSuccess: !error, isPending: false,
    isFetching: false, refetch: vi.fn().mockResolvedValue({}) });
const show = element => render(<MemoryRouter>{element}</MemoryRouter>);
beforeEach(() => {
    state.config = query({ enabled: true });
    state.stores = query([{ id: 12, name: '합성 가게' }]);
    state.list = query({ content: [{ id: 4, title: '합성 소식', state: 'DRAFT' }], totalElements: 1 });
    state.intro = { isError: false, isLoading: false, isFetching: false, refetch: vi.fn().mockResolvedValue({}) };
    state.useParams.mockImplementation(defaults => [defaults, vi.fn()]);
});

it.each([
    ['/business', businessTabSearch], ['/admin', adminTabSearch],
])('keeps the legacy draft page and view when %s normalizes the address and managed news has fewer pages', async (path, tabSearch) => {
    const { useQueryParamsState } = await vi.importActual('../../hooks/useQueryParamState');
    state.useParams.mockImplementation(useQueryParamsState);
    function Workspace() {
        const { search } = useLocation();
        const navigate = useNavigate();
        useEffect(() => {
            const normalized = `?${tabSearch(search, 'news')}`;
            if (normalized !== search) navigate({ search: normalized }, { replace: true });
        }, [search, navigate]);
        return <StoreNewsTab />;
    }
    function DraftLocation() {
        const { search } = useLocation();
        return <output aria-label="임시보관함 주소">{search}</output>;
    }
    render(<MemoryRouter initialEntries={[`${path}?tab=news&newsStore=ALL&newsState=DRAFT&newsPage=3&view=cards`]}>
        <Routes>
            <Route path={path} element={<Workspace />} />
            <Route path="/drafts" element={<DraftLocation />} />
        </Routes>
    </MemoryRouter>);
    expect((await screen.findByRole('status', { name: '임시보관함 주소' })).textContent).toBe('?tab=news&page=3&view=cards');
});

describe('business read failure ownership', () => {
    it('내 소식에서 가게와 상태를 함께 적용하면 기존 보기를 유지하고 첫 페이지로 돌아가요', async () => {
        const { useQueryParamsState } = await vi.importActual('../../hooks/useQueryParamState');
        state.useParams.mockImplementation(useQueryParamsState);
        state.list = query({ content: [], totalElements: 61 });
        function Location() {
            const { search } = useLocation();
            return <output aria-label="소식 목록 주소">{search}</output>;
        }
        render(<MemoryRouter initialEntries={['/business?tab=news&newsPage=2&view=cards']}>
            <StoreNewsTab /><Location />
        </MemoryRouter>);
        const current = () => new URLSearchParams(screen.getByRole('status', { name: '소식 목록 주소' }).textContent);
        const before = current().toString();
        fireEvent.click(screen.getByRole('button', { name: '내 소식 필터' }));
        fireEvent.click(await screen.findByRole('radio', { name: '합성 가게' }));
        fireEvent.click(screen.getByRole('radio', { name: '게시됨' }));
        expect(current().toString()).toBe(before);
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(Object.fromEntries(current())).toMatchObject({
            tab: 'news', newsStore: '12', newsState: 'PUBLISHED', newsPage: '1', view: 'cards',
        });
    });

    it('keeps the view, write and drafts controls together in the management toolbar', () => {
        const { container } = show(<StoreNewsTab />);
        const tools = container.querySelector('.reserve-store-news-manage-toolbar > .reserve-store-news-actions');
        for (const control of [
            screen.getByRole('button', { name: '사진형 보기로 전환' }),
            screen.getByRole('button', { name: '가게 소식 작성' }),
            screen.getByRole('link', { name: '가게 소식 임시보관함' }),
        ]) expect(tools).toContainElement(control);
    });

    it('retains a failed policy refresh after news is disabled and retries no inactive reads', async () => {
        state.config = query({ enabled: false }, failure);
        state.stores = query(state.stores.data, { status: 403 });
        state.list = query(state.list.data, { status: 403 });
        show(<StoreNewsTab />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('가게 소식 상태를 갱신하지 못했어요.');
        expect(screen.queryByText('합성 소식')).not.toBeInTheDocument();
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.config.refetch).toHaveBeenCalledOnce();
        expect(state.stores.refetch).not.toHaveBeenCalled();
        expect(state.list.refetch).not.toHaveBeenCalled();
    });
    it.each([false, true])('collapses store, policy and news failures while preserving usable rows (%s)', async cached => {
        state.config = query(state.config.data, failure);
        state.stores = query(state.stores.data, failure);
        state.list = query(cached ? state.list.data : undefined, failure);
        show(<StoreNewsTab />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent(cached ? '가게 소식을 갱신하지 못했어요.' : '내 소식을 불러오지 못했어요.');
        expect(Boolean(screen.queryByText('합성 소식'))).toBe(cached);
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        for (const read of [state.config, state.stores, state.list]) expect(read.refetch).toHaveBeenCalledOnce();
    });

    it('keeps a store-only failure beside usable news', () => {
        state.stores = query(undefined, failure);
        show(<StoreNewsTab />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('내 가게를 불러오지 못했어요.');
        expect(screen.getByText('합성 소식')).toBeInTheDocument();
    });

    it('does not expose cached news after a denied policy response', () => {
        state.config = query(state.config.data, { status: 403 });
        show(<StoreNewsTab />);
        expect(screen.getByRole('alert')).toHaveTextContent('조회 권한이 없어요.');
        expect(screen.queryByText('합성 소식')).not.toBeInTheDocument();
    });

    it('retries store and chat setting failures from one primary notice', async () => {
        state.stores = query(state.stores.data, failure);
        Object.assign(state.intro, { isError: true, error: failure });
        show(<ChatIntroTab />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('채팅 설정을 처리하지 못했어요');
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.stores.refetch).toHaveBeenCalledOnce();
        expect(state.intro.refetch).toHaveBeenCalledOnce();
        expect(screen.queryByText('합성 채팅 설정')).not.toBeInTheDocument();
    });
});
