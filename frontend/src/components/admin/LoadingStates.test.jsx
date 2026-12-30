import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { finishModalClose } from '../../test/finishModalClose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAdsTab from './AdminAdsTab';
import AuditLogTab from './AuditLogTab';
import BusinessVerificationTab from './BusinessVerificationTab';
import MembersTab from './MembersTab';
import StoresAdminTab from './StoresAdminTab';
import ReservationsAllTab from './ReservationsAllTab';
import TrashTab from './TrashTab';
import PaymentOperationsTab from './PaymentOperationsTab';
import MailboxTab from './MailboxTab';
import AdManageTab from '../advertisement/AdManageTab';
import StatisticsTab from '../business/StatisticsTab';
import BusinessPanel from '../../pages/business/BusinessPanel';
import ListSearchField from '../common/ListSearchField';

const state = vi.hoisted(() => ({
    query: {}, stores: {}, thread: {}, reload: vi.fn(), apiGet: vi.fn(),
    renderBusinessRows: false, renderReservationNames: false,
    queryOptions: null, dataTableProps: null, setQueryParams: vi.fn(), queryParams: null, manage: {}, width: 390,
}));

vi.mock('@tanstack/react-query', () => ({
    useInfiniteQuery: () => ({ isPending: true, isFetching: true }),
    useQuery: (options) => {
        state.queryOptions = options;
        return state.query;
    },
    useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueriesData: vi.fn(), setQueryData: vi.fn() }),
    useIsFetching: () => 0,
    useMutation: () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() }),
    keepPreviousData: (value) => value,
}));
vi.mock('../../api/axios', () => ({ default: { get: state.apiGet, post: vi.fn(), delete: vi.fn() } }));
vi.mock('../../hooks', () => ({
    useMessage: () => ({ message: { error: vi.fn(), success: vi.fn() }, confirm: vi.fn() }),
    useQueryParamsState: (defaults) => [state.queryParams ?? defaults, state.setQueryParams],
    useWindowWidth: () => state.width,
    useMyStores: () => state.stores,
    useAdPayment: () => ({ pay: vi.fn(), payExisting: vi.fn(), paying: false, payingId: null }),
    useImagePreview: () => ({ handlePreview: vi.fn(), suppressLinkNavigation: vi.fn(), previewNode: null }),
    useFormErrors: () => ({ errors: {}, validate: vi.fn(), clearError: vi.fn(), resetErrors: vi.fn() }),
}));
vi.mock('../../hooks/useChatThread', () => ({ default: () => state.thread }));
vi.mock('../../hooks/useMailDrafts', () => ({ default: () => ({ ownerId: null, queryKey: ['local-mail-drafts'], query: {} }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: { error: vi.fn(), success: vi.fn() }, confirm: vi.fn() }) }));
vi.mock('../../hooks/useWindowWidth', () => ({ useWindowWidth: () => state.width }));
vi.mock('../../hooks/useDocumentTitle', () => ({ default: vi.fn() }));
vi.mock('../../hooks/useManageReservations', () => ({ default: () => ({
    reservations: [], total: 0, totalPages: 0, error: null, loading: false, refetching: false,
    actionLoading: null, refetch: vi.fn(), ...state.manage,
}) }));
vi.mock('../reservation/QrScannerTab', () => ({ default: () => null }));
vi.mock('../chat/ChatBubbleList', () => ({ default: () => <div data-testid="chat-bubbles" /> }));
vi.mock('../common/Skeletons', () => ({ Bone: () => <div data-testid="bone" /> }));
vi.mock('../common', () => {
    const Placeholder = () => null;
    const DataTable = ({ columns = [], dataSource = [], ...props }) => {
        state.dataTableProps = { columns, dataSource, ...props };
        const visibleColumn = state.renderBusinessRows ? columns.find(column => column.key === 'actions')
            : state.renderReservationNames ? columns.find(column => column.key === 'storeName') : undefined;
        return <div data-testid="data-table">
            {visibleColumn && dataSource.map(row => (
                <div key={row.id}>{visibleColumn.render(row[visibleColumn.dataIndex], row)}</div>
            ))}
        </div>;
    };
    return {
        AdminTableSkeleton: () => <div data-testid="table-skeleton" />,
        DataTable,
        PagedDataTable: ({ placeholder, ...table }) => placeholder || <DataTable {...table} />,
        DataState: ({ state: dataState = 'empty', title, subject, onRetry }) => <section role={dataState === 'error' ? 'alert' : undefined}>
            <span>{title ?? `${subject ?? '목록'}을 불러오지 못했어요.`}</span>
            {onRetry && <button onClick={onRetry}>다시 불러오기</button>}
        </section>,
        FilterToolbar: ({ selects, search }) => <>
            <button onClick={state.query.refetch}>새로고침</button>
            {selects?.[0]?.options?.[0]?.label === '전체 가게' && <button disabled={selects[0].disabled}>가게 필터</button>}
            {search && <ListSearchField {...search} />}
        </>,
        FilterMenu: ({ value, options = [], disabled, loading, ...props }) => <button disabled={disabled} aria-busy={loading || undefined} {...props}>{options.find(option => option.value === value)?.label}</button>,
        PageContainer: ({ children }) => <div>{children}</div>,
        ReservationCardSkeleton: Placeholder,
        ReservationSummaryCardSkeleton: Placeholder,
        RefreshButton: ({ onReload }) => <button onClick={onReload}>새로고침</button>,
        Button: ({ children, onClick, disabled }) => <button onClick={onClick} disabled={disabled}>{children}</button>,
        UnreadPill: Placeholder,
        SegmentedControl: Placeholder,
        SegmentedGrid: Placeholder,
        FormModal: Placeholder,
        FormInput: Placeholder,
        FormTextArea: Placeholder,
        FormField: Placeholder,
        FormSelect: Placeholder,
        FormDatePicker: { RangePicker: Placeholder },
        ModalLoading: Placeholder,
        FilterSelect: Placeholder,
        StatCard: ({ label, value, loading }) => <div>{label}: {loading ? '준비 중' : value}</div>,
        ChartCard: ({ children }) => <div>{children}</div>,
        PieLegend: Placeholder,
    };
});

const TABLE_TABS = [
    ['광고 관리', AdminAdsTab], ['시스템 로그', AuditLogTab],
    ['사업자 인증', BusinessVerificationTab], ['회원', MembersTab],
    ['가게', StoresAdminTab], ['예약', ReservationsAllTab],
    ['휴지통', TrashTab], ['결제 운영', PaymentOperationsTab],
];
const PLACEHOLDER_TABLE_TABS = TABLE_TABS;

beforeEach(() => {
    state.reload.mockReset();
    state.apiGet.mockReset();
    state.setQueryParams.mockReset();
    state.queryOptions = null;
    state.dataTableProps = null;
    state.queryParams = null;
    state.renderBusinessRows = false;
    state.renderReservationNames = false;
    state.manage = {};
    state.width = 390;
    state.query = {
        data: undefined, isLoading: false, isPending: false, isFetching: false, isPlaceholderData: false,
        error: null, isError: false, refetch: vi.fn(),
    };
    state.stores = { stores: [], loading: false, error: null, refetch: vi.fn() };
    state.thread = { messages: [], loading: false, loadError: false, reload: state.reload, sending: false, send: vi.fn() };
});

describe.each(TABLE_TABS)('%s loading states', (_label, Component) => {
    it('shows the existing skeleton while loading', () => {
        Object.assign(state.query, { isLoading: true, isPending: true, isFetching: true });
        render(<Component />);
        expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
        expect(screen.queryByTestId('data-table')).not.toBeInTheDocument();
    });

    it('keeps rendered rows during a cached manual refresh', () => {
        state.query.data = Component === TrashTab ? { items: [], totalElements: 12 } : {
            content: [], ads: [], logs: [], items: [], members: [], stores: [], reservations: [],
            totalElements: 12, page: { totalElements: 12 },
        };
        state.query.isFetching = true;
        render(<Component />);
        expect(screen.getByTestId('data-table')).toBeInTheDocument();
        expect(screen.queryByTestId('table-skeleton')).not.toBeInTheDocument();
    });

    it('does not present a failed request as a successful empty table', () => {
        Object.assign(state.query, { isError: true, error: new Error('offline') });
        render(<Component />);
        expect(screen.getByRole('alert')).toHaveTextContent('불러오지 못했어요');
        expect(screen.queryByTestId('data-table')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
        expect(state.query.refetch).toHaveBeenCalledOnce();
    });

    it('keeps successful zero results in the normal table', () => {
        if (Component === TrashTab) state.query.data = { items: [], totalElements: 0 };
        render(<Component />);
        expect(screen.getByTestId('data-table')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
});

describe.each(PLACEHOLDER_TABLE_TABS)('%s query transitions', (_label, Component) => {
    it('uses the table skeleton while retained rows belong to the previous query', () => {
        void _label;
        state.query.data = Component === TrashTab ? { items: [], totalElements: 12 } : {
            content: [], ads: [], logs: [], items: [], members: [], stores: [], reservations: [],
            totalElements: 12, page: { totalElements: 12 },
        };
        Object.assign(state.query, { isFetching: true, isPlaceholderData: true });
        render(<Component />);
        expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
        expect(screen.queryByTestId('data-table')).not.toBeInTheDocument();
    });
});

describe.each([
    ['광고', AdminAdsTab, { search: '새 검색', page: '0' }],
    ['사업자 인증', BusinessVerificationTab, { search: '새 검색', page: '1' }],
    ['회원', MembersTab, { search: '새 검색', page: '1' }],
    ['가게', StoresAdminTab, { search: '새 검색', page: '1' }],
    ['예약', ReservationsAllTab, { search: '새 검색', page: '1' }],
    ['사업자 광고', AdManageTab, { advertisementSearch: '새 검색', advertisementPage: '0' }],
])('%s 확정형 검색', (_label, Component, patch) => {
    it('입력 중에는 목록을 유지하고 검색을 확정할 때 첫 페이지에서 조회해요', () => {
        state.query.data = { content: [], ads: [], items: [], members: [], stores: [], reservations: [], totalElements: 12 };
        const renderTab = () => <MemoryRouter><Component /></MemoryRouter>;
        const { rerender } = render(renderTab());
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: '새 검색' } });
        expect(state.setQueryParams).not.toHaveBeenCalled();
        expect(screen.getByTestId('data-table')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '검색', exact: true }));
        expect(state.setQueryParams).toHaveBeenCalledExactlyOnceWith(patch);
        Object.assign(state.query, { isFetching: true, isPlaceholderData: true });
        rerender(renderTab());
        expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
        expect(screen.queryByTestId('data-table')).toBeNull();
    });
});

it('opens the admin reservation detail from the table and clears it after loss of access', () => {
    state.renderReservationNames = true;
    state.query.data = { content: [{
        id: 71, storeName: '예시 가게', reservationCode: 'DEMO-71', status: 'CANCELLED',
        reservationDate: '2026-01-02', reservationTime: '12:00', guestCount: 2, depositAmount: 0,
    }], totalElements: 1 };
    const view = render(<ReservationsAllTab />);
    fireEvent.click(screen.getByRole('button', { name: '예시 가게 예약 상세 보기' }));
    expect(screen.getByRole('dialog', { name: '예약 상세' })).toHaveTextContent('DEMO-71');
    state.query.error = Object.assign(new Error('Access denied'), { status: 403 });
    view.rerender(<ReservationsAllTab />);
    expect(screen.queryByRole('dialog', { name: '예약 상세' })).toBeNull();
    state.query.error = null;
    view.rerender(<ReservationsAllTab />);
    expect(screen.queryByRole('dialog', { name: '예약 상세' })).toBeNull();
});

it('관리자 예약 필터는 검색어와 보기를 유지하며 상태와 정렬을 함께 반영해요', async () => {
    state.queryParams = { search: '합성 검색', status: 'ALL', sort: 'recent', view: 'list', page: '3' };
    render(<ReservationsAllTab />);
    fireEvent.click(screen.getByRole('button', { name: '관리자 예약 목록 필터' }));
    fireEvent.click(await screen.findByRole('radio', { name: '취소됨' }));
    fireEvent.click(screen.getByRole('radio', { name: '오래된 예약순' }));
    expect(state.setQueryParams).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(state.setQueryParams).toHaveBeenCalledExactlyOnceWith({ status: 'CANCELLED', sort: 'oldest', page: '1' });
});

it('첫 페이지에서 예약 상태를 바꾼 결과만 한 번 전환하고 상세와 배경 갱신은 유지해요', () => {
    state.renderReservationNames = true;
    const data = { content: [{
        id: 71, storeName: '합성 가게', reservationCode: 'DEMO-71', status: 'CANCELLED',
        reservationDate: '2026-01-02', reservationTime: '12:00', guestCount: 2, depositAmount: 0,
    }], totalElements: 1 };
    state.query.data = data;
    state.queryParams = { search: '', status: 'ALL', sort: 'recent', view: 'list', page: '1' };
    const { rerender } = render(<ReservationsAllTab />);
    const list = screen.getByTestId('data-table').parentElement;
    const transition = vi.fn(() => ({ cancel: vi.fn() }));
    list.parentElement.animate = transition;
    list.animate = vi.fn();
    state.queryParams = { ...state.queryParams, status: 'CANCELLED', sort: 'oldest' };
    Object.assign(state.query, { data: undefined, isLoading: true, isFetching: true });
    rerender(<ReservationsAllTab />);
    expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
    expect(transition).not.toHaveBeenCalled();
    Object.assign(state.query, { data, isLoading: false, isFetching: false });
    rerender(<ReservationsAllTab />);
    expect(transition).toHaveBeenCalledOnce();
    state.query.isFetching = true;
    rerender(<ReservationsAllTab />);
    state.query.isFetching = false;
    rerender(<ReservationsAllTab />);
    fireEvent.click(screen.getByRole('button', { name: '합성 가게 예약 상세 보기' }));
    expect(screen.getByRole('dialog', { name: '예약 상세' })).toBeInTheDocument();
    expect(transition).toHaveBeenCalledOnce();
    expect(list.animate).not.toHaveBeenCalled();
});

it('관리자 예약은 같은 범위의 정렬만 유지하고 다른 상태에서는 골격을 보여요', () => {
    const data = { content: [{ id: 1 }, { id: 2 }], totalElements: 24 };
    state.query.data = data;
    state.queryParams = { search: '', status: 'ALL', sort: 'recent', view: 'list', page: '2' };
    const view = render(<ReservationsAllTab />);
    const originalKey = state.queryOptions.queryKey;
    const sort = screen.getByRole('button', { name: '관리자 예약 목록 필터' });
    sort.focus();
    state.queryParams = { ...state.queryParams, sort: 'oldest', page: '1' };
    view.rerender(<ReservationsAllTab />);
    const retained = state.queryOptions.placeholderData(data, { queryKey: originalKey, state: {} });
    expect(state.queryOptions.placeholderData(data, { queryKey: originalKey, state: { error: { status: 403 } } })).toBeUndefined();
    Object.assign(state.query, { data: retained, isFetching: true, isPlaceholderData: true });
    view.rerender(<ReservationsAllTab />);
    expect(state.dataTableProps.dataSource).toEqual(data.content);
    expect(view.container.querySelector('.ant-pagination-item-active')).toHaveTextContent('2');
    expect(screen.queryByTestId('table-skeleton')).toBeNull();
    expect(sort).toHaveFocus();

    state.queryParams = { ...state.queryParams, status: 'CANCELLED' };
    view.rerender(<ReservationsAllTab />);
    expect(state.queryOptions.placeholderData(data, { queryKey: originalKey, state: {} })).toBeUndefined();
    Object.assign(state.query, { data: undefined, isLoading: true, isPlaceholderData: false });
    view.rerender(<ReservationsAllTab />);
    expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
    expect(sort).toBeEnabled();
    expect(sort).toHaveFocus();
});

it('keeps a mail lookup failure separate from the empty mailbox', () => {
    state.queryParams = { search: '', page: '1', mailFolder: 'sent' };
    Object.assign(state.query, { isError: true, error: new Error('offline') });
    render(<MemoryRouter><MailboxTab /></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('보낸 메일을 불러오지 못했어요');
    expect(screen.queryByText('보낸 메일이 없어요')).not.toBeInTheDocument();
});

it('keeps the mailbox trash action in the selected detail only', ({ onTestFinished }) => {
    vi.stubGlobal('innerWidth', state.width);
    onTestFinished(() => vi.unstubAllGlobals());
    state.queryParams = { search: '', page: '1', mailFolder: 'sent' };
    state.query.data = {
        mails: [{
            id: 31,
            toEmail: 'member@example.com',
            subject: '테스트 메일',
            bodyPreview: '본문 미리보기',
            body: '본문',
            sentAt: '2026-09-22T10:00:00',
        }],
        totalElements: 1,
    };

    render(<MemoryRouter><MailboxTab /></MemoryRouter>);

    expect(screen.queryByRole('button', { name: /메일을 휴지통으로/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('테스트 메일'));
    const actions = screen.getByRole('group', { name: '선택한 메일 작업' });
    expect(actions.previousElementSibling).toHaveClass('reserve-detail-info-rows');
    expect(actions).not.toContainElement(screen.getByRole('button', { name: '목록으로' }));
    expect(screen.getByRole('button', { name: /휴지통$/ })).toBeInTheDocument();
});

it('keeps an ad lookup failure separate from the empty ad table', () => {
    Object.assign(state.query, { isError: true, error: new Error('offline') });
    render(<AdManageTab />);
    expect(screen.getByRole('alert')).toHaveTextContent('광고 목록을 불러오지 못했어요');
    expect(screen.queryByTestId('data-table')).not.toBeInTheDocument();
});

it('collapses failed ad and store filter reads and retries both from the primary error', () => {
    const refetchStores = vi.fn().mockResolvedValue(null);
    state.stores = { stores: [{ id: 12, name: '합성 가게' }], loading: false, error: new Error('stores offline'), refetch: refetchStores };
    Object.assign(state.query, { isError: true, error: new Error('ads offline') });
    render(<AdManageTab />);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(state.query.refetch).toHaveBeenCalledOnce();
    expect(refetchStores).toHaveBeenCalledOnce();
});

it('keeps ads visible and retries the failed store filter from the result area', () => {
    const refetchStores = vi.fn();
    state.stores = { stores: [], loading: false, error: new Error('offline'), refetch: refetchStores };
    state.query.data = { ads: [], totalElements: 0 };
    render(<AdManageTab />);

    expect(screen.getByRole('alert')).toHaveTextContent('가게 필터 목록을 불러오지 못했어요');
    expect(screen.getByRole('button', { name: '광고 가게 필터' })).toBeDisabled();
    expect(screen.getByTestId('data-table')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetchStores).toHaveBeenCalledOnce();
});

it('requests the paged business ad contract and wires Spring Boot page metadata to the table', async () => {
    state.apiGet
        .mockResolvedValueOnce({ content: [{ id: 21, storeName: '광고 가게' }], page: { totalElements: 41 } })
        .mockResolvedValueOnce({ content: [], totalElements: 7 });
    const { rerender } = render(<AdManageTab />);

    expect(state.queryOptions.queryKey).toEqual(['ads', 'my', {
        page: 0, size: 20, storeFilter: 'ALL', search: '',
    }]);
    const signal = new AbortController().signal;
    await expect(state.queryOptions.queryFn({ signal })).resolves.toEqual({
        ads: [{ id: 21, storeName: '광고 가게' }],
        totalElements: 41,
    });
    expect(state.apiGet).toHaveBeenNthCalledWith(1, '/api/advertisements/my', {
        params: { page: 0, size: 20 }, signal,
    });
    await expect(state.queryOptions.queryFn({ signal })).resolves.toEqual({ ads: [], totalElements: 7 });

    state.query.data = { ads: [{ id: 21, storeName: '광고 가게' }], totalElements: 41 };
    rerender(<AdManageTab />);
    expect(state.dataTableProps.pagination).toMatchObject({ current: 1, pageSize: 20, total: 41 });
    state.dataTableProps.pagination.onChange(2);
    expect(state.setQueryParams).toHaveBeenCalledWith({ advertisementPage: '1' });
});

it('광고 가게 필터를 적용하면 검색어는 유지하고 페이지를 처음으로 돌려요', async () => {
    state.queryParams = { advertisementSearch: '스튜디오', advertisementStore: 'ALL', advertisementPage: '1' };
    state.stores.stores = [{ id: 42, name: '합성 광고 가게' }];
    state.query.data = { ads: [], totalElements: 41 };
    render(<AdManageTab />);
    const filter = screen.getByRole('button', { name: '광고 가게 필터' });
    expect(filter.querySelector('svg')).toBeInTheDocument();
    fireEvent.click(filter);
    fireEvent.click(await screen.findByRole('radio', { name: '합성 광고 가게' }));
    expect(state.setQueryParams).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(state.setQueryParams).toHaveBeenCalledExactlyOnceWith({ advertisementStore: '42', advertisementPage: '0' });
});

it('sends business ad filters to the server page query', async () => {
    state.queryParams = {
        advertisementSearch: ' 스튜디오 ',
        advertisementStore: '42',
        advertisementPage: '1',
    };
    state.apiGet.mockResolvedValueOnce({ content: [], page: { totalElements: 0 } });
    render(<AdManageTab />);

    expect(state.queryOptions.queryKey).toEqual(['ads', 'my', {
        page: 1, size: 20, storeFilter: '42', search: '스튜디오',
    }]);
    const signal = new AbortController().signal;
    await state.queryOptions.queryFn({ signal });
    expect(state.apiGet).toHaveBeenCalledWith('/api/advertisements/my', {
        params: { page: 1, size: 20, storeId: 42, search: '스튜디오' }, signal,
    });
});

it('keeps a store lookup failure separate from zero stores in statistics', () => {
    state.stores.error = 'offline';
    render(<StatisticsTab />);
    expect(screen.getByRole('alert')).toHaveTextContent('가게 목록을 불러오지 못했어요');
    expect(screen.queryByText('등록된 가게가 없어요.')).not.toBeInTheDocument();
});

it('does not fabricate zero revenue or reviews when statistics fail', () => {
    state.stores.stores = [{ id: 31, name: '가게31' }];
    Object.assign(state.query, { isError: true, error: new Error('offline') });
    render(<StatisticsTab />);
    expect(screen.getByRole('alert')).toHaveTextContent('통계를 불러오지 못했어요');
    expect(screen.queryByText(/예약금 순결제액:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/리뷰 수:/)).not.toBeInTheDocument();
});

it('labels retained statistics when a refresh fails', () => {
    state.stores.stores = [{ id: 31, name: '가게31' }];
    Object.assign(state.query, { data: { totalDepositRevenue: 2000, reviewCount: 3 }, isError: true, error: new Error('offline') });
    render(<StatisticsTab />);
    expect(screen.getByRole('alert')).toHaveTextContent('이전 조회 결과');
    expect(screen.getByText('예약금 순결제액: 2,000')).toBeInTheDocument();
});

it.each([false, true])('combines failed statistics and store refreshes without losing available data (%s)', cached => {
    const refetchStores = vi.fn().mockResolvedValue(null);
    state.stores = { stores: [{ id: 31, name: '합성 가게' }], loading: false, error: new Error('stores offline'), refetch: refetchStores };
    Object.assign(state.query, { data: cached ? { totalDepositRevenue: 2000, reviewCount: 3 } : undefined,
        isError: true, error: new Error('statistics offline') });
    render(<StatisticsTab />);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(Boolean(screen.queryByText('예약금 순결제액: 2,000'))).toBe(cached);
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(state.query.refetch).toHaveBeenCalledOnce();
    expect(refetchStores).toHaveBeenCalledOnce();
});

it('keeps the partner filter skeleton noninteractive until its shared lookup is ready', async () => {
    state.stores = { stores: [], loading: true, error: null, refetch: vi.fn() };
    const { container, rerender } = render(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: '사업자 예약 목록 필터' })).toBeNull();
    const skeleton = container.querySelector('.reserve-reservation-filters[aria-hidden="true"]');
    expect(skeleton).not.toBeNull();
    expect(skeleton.querySelectorAll('.reserve-skeleton-block').length).toBeGreaterThan(1);
    state.stores = { stores: [], loading: false, error: null, refetch: vi.fn() };
    rerender(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    const trigger = screen.getByRole('button', { name: '사업자 예약 목록 필터' });
    expect(trigger).toBeEnabled();
    fireEvent.click(trigger);
    expect(await screen.findByRole('radio', { name: '전체 가게' })).toBeEnabled();
});

it('offers an explicit retry when the shared partner store lookup fails', async () => {
    const refetchStores = vi.fn();
    state.stores = { stores: [], loading: false, error: new Error('offline'), refetch: refetchStores };
    const { rerender } = render(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('가게별 필터');
    const trigger = screen.getByRole('button', { name: '사업자 예약 목록 필터' });
    fireEvent.click(trigger);
    expect(await screen.findByRole('radio', { name: '전체 가게' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '전체 상태' })).toBeEnabled();
    const dialog = screen.getByRole('dialog', { name: '필터' });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await finishModalClose(dialog);
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: '가게 필터' })).toBeNull());
    // 필터용 가게 조회 오류로 예약 목록을 숨기지 않는다.
    expect(screen.getByText('예약 내역이 없어요.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetchStores).toHaveBeenCalledOnce();
    state.stores = { stores: [], loading: false, error: null, refetch: refetchStores };
    rerender(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(await screen.findByRole('radio', { name: '전체 가게' })).toBeEnabled();
});

it('좁은 화면의 인증 대기는 승인·거절 옆에 상세보기 아이콘을 유지해요', () => {
    state.width = 575;
    state.renderBusinessRows = true;
    state.query.data = { items: [{ id: 73, status: 'PENDING' }], totalElements: 1 };
    render(<BusinessVerificationTab mode="pending" />);
    expect(screen.getByRole('button', { name: '상세보기' })).toHaveClass('reserve-icon-tool');
    expect(screen.getByRole('button', { name: /승인$/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /거절$/ })).toBeEnabled();
});

it.each([575, 576])('keeps a failed business verification detail open and retries only that item at %ipx', async width => {
    state.width = width;
    state.renderBusinessRows = true;
    state.query.data = {
        items: [{ id: 73, memberId: 31, memberName: '테스트 회원', memberEmail: 'member@example.com', businessName: '테스트 상호', status: 'APPROVED' }],
        totalElements: 1,
    };
    state.apiGet
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ id: 73, memberName: '테스트 회원', memberEmail: 'member@example.com', businessName: '테스트 상호', status: 'APPROVED' });
    render(<BusinessVerificationTab mode="all" />);

    const detail = screen.getByRole('button', { name: '상세보기' });
    expect(detail).toHaveTextContent('상세보기');
    expect(detail.querySelector('svg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /자격취소/ })).toHaveTextContent('자격취소');
    fireEvent.click(detail);
    expect(await screen.findByRole('alert')).toHaveTextContent('상세 정보를 불러오지 못했어요.');
    expect(screen.getByRole('dialog', { name: '사업자 인증 상세' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(state.apiGet).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('테스트 상호')).toBeInTheDocument();
});

it('marks QR check-in as the active partner tab only while its sheet is open', async () => {
    state.width = 1100;
    render(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    const reservationsTab = screen.getByRole('link', { name: /예약 관리$/ });
    const qrTab = screen.getByRole('link', { name: /QR 체크인$/ });

    fireEvent.click(qrTab);
    expect(qrTab).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('dialog', { name: 'QR 체크인' })).toBeInTheDocument();

    fireEvent.click(document.querySelector('.reserve-qr-sheet .ant-modal-close'));
    await waitFor(() => expect(reservationsTab).toHaveAttribute('aria-current', 'page'));
});

it.each([false, true])('retries both failed partner lookups through one notice (cached rows=%s)', cached => {
    const refetchStores = vi.fn().mockResolvedValue(null);
    const refetchReservations = vi.fn().mockResolvedValue(null);
    state.stores = { stores: cached ? [{ id: 12, name: '합성 가게' }] : [], loading: false, error: new Error('stores offline'), refetch: refetchStores };
    state.manage = { error: new Error('reservations offline'), refetch: refetchReservations,
        ...(cached ? { reservations: [{ id: 7, storeName: '합성 가게', status: 'CONFIRMED' }] } : {}) };
    const { rerender } = render(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetchStores).toHaveBeenCalledOnce();
    expect(refetchReservations).toHaveBeenCalledOnce();
    state.stores.error = null;
    state.manage.error = null;
    state.manage.reservations = [];
    rerender(<MemoryRouter><BusinessPanel /></MemoryRouter>);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('예약 내역이 없어요.')).toBeInTheDocument();
});
