import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SearchResults from './SearchResults';
import { searchCatalog } from '../../constants/searchCatalog';

const auth = { user: { id: 7, role: 'USER', termsAgreed: true }, isLoggedIn: true };
const query = () => ({ isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
const emptyGroups = keys => ({ groups: keys.map(key => ({ key, items: [], error: null, hasMore: false })) });
function result(patch = {}) {
    return { keyword: '공방', valid: true, ready: true, confirmed: true, remoteConfirmed: true, catalog: [],
        publicQuery: query(), personalQuery: query(), personalAllowed: true,
        publicData: emptyGroups(['stores', 'benefits', 'feed']), personalData: emptyGroups(['reservations', 'waiting', 'messages']), ...patch };
}
const show = value => {
    const onSubmit = vi.fn(); const onChoose = vi.fn();
    return { onSubmit, onChoose, ...render(<MemoryRouter><SearchResults result={value} onSubmit={onSubmit} onChoose={onChoose} /></MemoryRouter>) };
};
it('renders no result subtree at all for an empty keyword', () => {
    const view = show(result({ keyword: '' }));
    expect(view.container).toBeEmptyDOMElement();
});
it('places the limit notice after the five visible rows only when more results exist', () => {
    const items = Array.from({ length: 6 }, (_, id) => ({ id, title: '예약 ' + id, path: '/my-reservations' }));
    const groups = [{ key: 'reservations', items, hasMore: true }, { key: 'waiting', items: items.slice(0, 1), hasMore: false }];
    show(result({ personalData: { groups } }));
    const list = screen.getByRole('list', { name: '내 예약 검색 결과' });
    expect(list.children).toHaveLength(5);
    const notice = screen.getByText('검색 결과를 최대 5개까지 보여드려요.');
    expect(list.nextElementSibling).toBe(notice);
    expect(notice).toHaveClass('reserve-search-result-limit');
});
it('uses the existing search action row during an unconfirmed draft without loaders or empty groups', () => {
    const view = show(result({ confirmed: false, remoteConfirmed: false }));
    const submit = screen.getByRole('button', { name: '공방 검색하기' });
    expect(submit).toHaveClass('reserve-search-recent-term');
    expect(submit.querySelector('.anticon-search')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull(); expect(view.container.querySelector('.reserve-data-state')).toBeNull();
    expect(view.container.querySelector('.reserve-skeleton-block')).toBeNull();
    fireEvent.click(submit); expect(view.onSubmit).toHaveBeenCalledWith('공방');
});
it('shows an immediately matched menu with the actual account-menu icon and no first-group top margin', () => {
    const view = show(result({ keyword: '내가 예약한', confirmed: false, remoteConfirmed: false, catalog: searchCatalog('내가 예약한', auth) }));
    const link = screen.getByRole('link', { name: '내 예약' });
    expect(link).toHaveAttribute('href', '/my-reservations'); expect(link.querySelector('.anticon-calendar')).toBeTruthy();
    const group = screen.getByRole('heading', { name: '메뉴·기능' }).closest('section');
    expect(group).not.toHaveClass('reserve-search-quick'); expect(group.style.marginTop).toBe('');
    expect(view.container.querySelector('.reserve-skeleton-block')).toBeNull();
});
it('shows headings only for groups with actual results and reuses the corresponding existing icon', () => {
    const value = result(); value.publicData.groups[0].items = [{ id: 81, title: '일치하는 공방', path: '/store/81' }];
    const view = show(value);
    expect(screen.getAllByRole('heading').map(node => node.textContent)).toEqual(['가게']);
    expect(screen.getByRole('link', { name: '일치하는 공방' }).querySelector('.anticon-shop')).toBeTruthy();
    expect(view.container.querySelector('.reserve-data-state')).toBeNull();
});
it('keeps the verification icon immediately beside the store title', () => {
    const value = result();
    value.publicData.groups[0].items = [{ id: 81, title: 'reserve', path: '/store/81', verifiedBusiness: true }];
    show(value);
    const title = screen.getByText('reserve');
    const badge = screen.getByRole('img', { name: '인증 사업자가 운영하는 가게' });
    expect(title.nextElementSibling).toBe(badge);
    expect(badge.parentElement).toHaveClass('reserve-messenger-badged-title');
});
it('places a public store thumbnail in the store row and falls back to the shop icon on image error', () => {
    const thumbnailUrl = 'https://cdn.reserve.it.kr/users/7/stores/81/thumbnails/store.webp';
    const value = result();
    value.publicData.groups[0].items = [{ id: 81, title: '일치하는 공방', path: '/store/81', thumbnailUrl }];
    show(value);
    const row = screen.getByRole('link', { name: '일치하는 공방' });
    const thumbnail = row.querySelector('.reserve-search-store-thumbnail');
    expect(thumbnail).toHaveAttribute('aria-hidden', 'true');
    expect(thumbnail).toHaveClass('reserve-store-list-row-image');
    const image = thumbnail.querySelector('img');
    expect(image).toHaveAttribute('src', thumbnailUrl);
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).not.toHaveAttribute('width');
    expect(image).not.toHaveAttribute('height');
    fireEvent.load(image);
    expect(image).toHaveClass('reserve-store-list-row-photo');
    expect(image).not.toHaveClass('reserve-loading-image');
    fireEvent.error(image);
    expect(thumbnail.querySelector('img')).toBeNull();
    expect(thumbnail.querySelector('.anticon-shop')).toBeInTheDocument();
});
it('shares the small cover URL with the store list and keeps the old photo as a fallback', () => {
    const thumbnailUrl = 'https://cdn.reserve.it.kr/users/7/stores/81/thumbnails/00000000-0000-4000-8000-000000000081.cover-v2.jpg';
    const value = result();
    value.publicData.groups[0].items = [{ id: 81, title: '검색 공방', path: '/store/81', thumbnailUrl }];
    show(value);
    const thumbnail = screen.getByRole('link', { name: '검색 공방' }).querySelector('.reserve-search-store-thumbnail');
    expect(thumbnail.querySelector('img')).toHaveAttribute('src', thumbnailUrl + '.512');
    fireEvent.error(thumbnail.querySelector('img'));
    expect(thumbnail.querySelector('img')).toHaveAttribute('src', thumbnailUrl);
});
it('uses one shared three-row skeleton for an explicitly confirmed pending search', () => {
    const value = result(); value.publicQuery.isLoading = true; value.publicQuery.isFetching = true;
    value.personalQuery.isLoading = true; value.personalQuery.isFetching = true;
    const view = show(value);
    expect(screen.getAllByLabelText('검색 결과를 불러오는 중')).toHaveLength(1);
    expect(view.container.querySelectorAll('li.reserve-search-recent-item')).toHaveLength(3);
    const rows = view.container.querySelectorAll('.reserve-search-skeleton-row');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
        expect(row).not.toHaveClass('reserve-search-recent-term');
        expect(row.closest('a, button, [tabindex]')).toBeNull();
        expect(row.querySelector('a, button, [tabindex]')).toBeNull();
        fireEvent.mouseOver(row);
        fireEvent.click(row);
    }
    for (const handler of [view.onSubmit, view.onChoose, value.personalQuery.refetch, value.publicQuery.refetch]) {
        expect(handler).not.toHaveBeenCalled();
    }
    expect(screen.queryByRole('heading')).toBeNull(); expect(view.container.querySelector('.reserve-data-state')).toBeNull();
    expect(view.container.querySelectorAll('.reserve-skeleton-block--local')).toHaveLength(9);
});
it('uses exactly one existing generic 3D empty state only after all confirmed results are empty', () => {
    const view = show(result());
    expect(screen.getByText('검색 결과가 없어요.')).toBeInTheDocument();
    expect(view.container.querySelectorAll('.reserve-data-state')).toHaveLength(1);
    expect(view.container.querySelectorAll('.reserve-state-illustration')).toHaveLength(1);
    expect(view.container.querySelector('.reserve-state-illustration img')).toHaveAttribute('src', expect.stringContaining('empty-generic'));
    expect(screen.queryByRole('heading')).toBeNull();
});
it('renders one shared partial-failure retry and preserves successful groups without a false empty state', () => {
    const value = result();
    value.publicData.groups[0].items = [{ id: 81, title: '남아 있는 가게', path: '/store/81' }];
    value.publicData.groups[1].error = { status: 503 }; value.personalData.groups[2].error = { status: 503 };
    show(value);
    expect(screen.getAllByRole('alert')).toHaveLength(1); expect(screen.getByRole('alert')).toHaveTextContent('혜택·메시지');
    expect(screen.getByRole('link', { name: '남아 있는 가게' })).toBeInTheDocument();
    expect(screen.queryByText('검색 결과가 없어요.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(value.publicQuery.refetch).toHaveBeenCalledTimes(1); expect(value.personalQuery.refetch).toHaveBeenCalledTimes(1);
});

it('교정 후보를 원문과 구분하고 선택했을 때만 검색을 확정한다', () => {
    const { onSubmit } = show(result({ keyword: '스터디오', confirmed: false, remoteConfirmed: false }));
    expect(screen.getByRole('heading', { name: '이 검색어를 찾으세요?' })).toBeInTheDocument();
    expect(screen.getByText('입력한 검색어: 스터디오')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '스튜디오 검색하기' })).toHaveAccessibleDescription('입력한 검색어: 스터디오');
    fireEvent.click(screen.getByRole('button', { name: '스튜디오 검색하기' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('스튜디오', '', 'correction');
});
it('모호한 대상은 기존 칩으로 선택하고 무결과나 로딩으로 표시하지 않는다', () => {
    const { onSubmit } = show(result({ keyword: '내일 예약', remoteConfirmed: false, awaitingChoice: true,
        plan: { choices: [{ id: 'reservations', label: '내일 내 예약' }, { id: 'stores', label: '예약할 가게 찾기' }] } }));
    expect(screen.queryByText('검색 결과가 없어요.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '내일 내 예약' }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('내일 예약', 'reservations');
});
