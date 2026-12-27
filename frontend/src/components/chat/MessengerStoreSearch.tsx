import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import PropTypes from 'prop-types';
import { ArrowLeftOutlined } from '../common/icons';
import { DataState } from '../common';
import Button from '../common/Button';
import IconTool from '../common/IconTool';
import SearchControls from '../common/SearchControls';
import SegmentedControl from '../common/SegmentedControl';
import { onFilterSelect } from '../common/filterSelection';
import ConversationListSkeleton from './ConversationListSkeleton';
import MessengerAvatar from './MessengerAvatar';
import { SupportAvatar } from './SupportIdentity';
import useMessengerSearch from '../../hooks/useMessengerSearch';
import useMessengerStore, { type MessengerSearchState as SearchState } from '../../store/useMessengerStore';
import useSearchTransition from '../../hooks/useSearchTransition';
import { SEARCH_MOTION_DURATION_MS } from '../layout/searchTransition';
import { refetchFailedReads } from '../../hooks/liveUpdateQueries';
import type { Id } from '../../services';
import type { Store } from '../../services/storeService';
import type { messengerSelectionKey } from '../../utils/messengerSelection';

type Selection = NonNullable<Parameters<typeof messengerSelectionKey>[0]>;
type Category = NonNullable<Parameters<typeof useMessengerSearch>[0]['category']>;
type Props = {
    search: SearchState; memberId?: Id | null; headingLevel?: 1 | 2; inert?: boolean;
    navigation?: ReactNode; onBack: () => void; onChoose: (selection: Selection) => void;
};
type SearchResults = ReturnType<typeof useMessengerSearch>;
type ConversationHit = SearchResults['conversations'][number];
type Hit = Pick<ConversationHit, 'id' | 'type' | 'kind' | 'title' | 'description'> &
    Partial<Pick<ConversationHit, 'roomId' | 'storeId' | 'messageId' | 'imageUrl'> & Pick<Store, 'ownerId' | 'status'>>;
type Group = { key: Exclude<Category, 'all'>; label: string; items: Hit[] };
type SearchQuery = SearchResults['query'] | SearchResults['stores']['query'];

const categories: { value: Category; label: string }[] = [{ value: 'all', label: '전체' }, { value: 'conversations', label: '대화 상대' },
    { value: 'messages', label: '메시지' }, { value: 'stores', label: '가게' }];
const positive = (value?: number | null): value is number => value != null && Number.isSafeInteger(value) && value > 0;
const selectable = (kind: string): kind is Selection['kind'] => ['support', 'store', 'owner', 'admin', 'direct'].includes(kind);
export default function MessengerStoreSearch({ search, memberId, headingLevel = 2, inert = false, navigation, onBack, onChoose }: Props) {
    const Heading = `h${headingLevel}` as const;
    const identity: string = useMessengerStore(state => state.sessionIdentity);
    const update: (patch: Partial<SearchState>, identity: string) => void = useMessengerStore(state => state.updateStoreSearch);
    const [composing, setComposing] = useState(false);
    const selectingRef = useRef(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const restoredKey = useRef<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const category = search.category || 'all';
    const selectedKey = search.selectedResultKey || (search.selectedStoreId ? 'STORE:' + search.selectedStoreId : null);
    const { isClosing, leaveSearch, motionClass } = useSearchTransition({
        inputRef, animateEntry: search.visible && !selectedKey && !inert, active: search.visible,
    });
    const result = useMessengerSearch({ keyword: search.keyword, page: search.page, category, composing, enabled: !inert && !isClosing });
    const { stores, query, keyword, ready } = result;
    const showPrivate = category !== 'stores';
    const showStores = category === 'all' || category === 'stores';
    const queries = [showPrivate && query, showStores && stores.query].filter((value): value is SearchQuery => Boolean(value));
    const loading = queries.some(value => value.isLoading);
    const fetching = queries.some(value => value.isFetching);
    const failedReads = queries.filter(value => value.isError);
    const hasError = failedReads.length > 0;
    const hasData = result.hasData || stores.hasData;
    const more = (showPrivate && result.more) || (showStores && stores.total > (search.page + 1) * 20);
    const groups: Group[] = [];
    if (showPrivate && category !== 'messages') groups.push({ key: 'conversations', label: '대화 상대', items: result.conversations });
    if (showPrivate && category !== 'conversations') groups.push({ key: 'messages', label: '메시지', items: result.messages });
    if (showStores) groups.push({ key: 'stores', label: '가게', items: stores.stores.map(store => ({ ...store, type: 'STORE', title: store.name,
        description: [store.category, store.address].filter(Boolean).join(' · '), imageUrl: store.mainImageUrl, kind: 'store', storeId: Number(store.id) })) });
    const count = groups.reduce((total, group) => total + group.items.length, 0);

    useLayoutEffect(() => { if (search.visible) selectingRef.current = false; }, [search.visible]);
    useLayoutEffect(() => {
        if (inert || loading || !hasData || !scrollRef.current) return;
        const key = category + ':' + keyword + ':' + search.page;
        if (restoredKey.current === key) return;
        restoredKey.current = key;
        scrollRef.current.scrollTop = search.scrollTop;
        if (selectedKey) scrollRef.current.querySelector<HTMLButtonElement>('[data-search-key="' + selectedKey + '"]')?.focus({ preventScroll: true });
    }, [inert, loading, hasData, category, keyword, search.page, search.scrollTop, selectedKey, result.conversations, result.messages, stores.stores]);
    const changeKeyword = (value: string) => update({ keyword: value, page: 0, scrollTop: 0, selectedStoreId: null, selectedResultKey: null, selectedThreadKey: null }, identity);
    const leave = (action: () => void) => leaveSearch(() => {
        if (useMessengerStore.getState().sessionIdentity === identity) action();
    });
    const cancel = () => leave(onBack);
    const unavailableFor = (hit: Hit) => hit.type === 'STORE' ? memberId != null && hit.ownerId != null && String(memberId) === String(hit.ownerId)
        ? '내 가게에는 문의를 보낼 수 없어요.' : hit.status && hit.status !== 'ACTIVE' ? '현재 문의를 받을 수 없는 가게예요.' : '' : '';
    const choose = (hit: Hit) => {
        const { kind } = hit;
        if (unavailableFor(hit) || selectingRef.current || !search.visible || !ready || !hasData
            || !selectable(kind)
            || (hit.kind === 'store' && !positive(hit.storeId))
            || (hit.type !== 'STORE' && !positive(hit.roomId))
            || (hit.type === 'MESSAGE' && !positive(hit.messageId))
            || useMessengerStore.getState().sessionIdentity !== identity) return;
        selectingRef.current = true;
        leave(() => onChoose({ kind, ...(positive(hit.storeId) ? { storeId: hit.storeId } : {}),
            ...(positive(hit.roomId) ? { roomId: hit.roomId } : {}), ...(positive(hit.messageId) ? { messageId: hit.messageId } : {}) }));
    };
    return <section className={'reserve-messenger-list reserve-messenger-store-search' + motionClass}
        style={{ '--reserve-search-motion-duration': String(SEARCH_MOTION_DURATION_MS) + 'ms' } as CSSProperties}
        inert={inert || isClosing ? true : undefined} aria-labelledby="reserve-messenger-store-search-title"
        onKeyDown={event => {
            if (event.key !== 'Escape' || composing || event.nativeEvent.isComposing) return;
            event.preventDefault(); event.stopPropagation(); cancel();
        }}>
        <header className="reserve-messenger-list-heading">
            <IconTool label={search.origin === 'home' ? '메신저 홈으로 돌아가기' : '대화 목록으로 돌아가기'} kind="navigation"
                icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={cancel} />
            <Heading id="reserve-messenger-store-search-title">채팅 검색</Heading>
        </header>
        <div className="reserve-search-header reserve-search-controls" aria-label="채팅 검색">
            <SearchControls value={search.keyword} onChange={changeKeyword} onCancel={cancel} inputRef={inputRef}
                label="대화 상대, 메시지, 가게 검색" placeholder="상대 이름, 대화 내용, 가게 검색" maxLength={100}
                autoFocus={!inert && !selectedKey} composing={composing}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={event => { changeKeyword(event.currentTarget.value); setComposing(false); }} />
        </div>
        <div className="reserve-messenger-search-filters reserve-search-motion-content"><SegmentedControl options={categories} value={category} aria-label="채팅 검색 범위"
            onChange={onFilterSelect(category, 'all', value => update({
                category: value, page: 0, scrollTop: 0, selectedStoreId: null, selectedResultKey: null,
            }, identity))} /></div>
        <div ref={scrollRef} className="reserve-messenger-list-scroll reserve-search-motion-content" aria-busy={Boolean(keyword) && (!ready || fetching)}
            onScroll={event => update({ scrollTop: event.currentTarget.scrollTop }, identity)}>
            {!keyword ? <DataState state="empty" kind="message" title="대화와 가게를 찾아보세요." description="상대 이름이나 대화 내용을 입력해주세요." />
                : !ready || loading ? <ConversationListSkeleton label="채팅 검색 중" withTime={false} /> : <>
                    {hasError && <DataState state="error" kind="message" compact
                        subject={failedReads.length > 1 ? '채팅·가게 검색' : failedReads[0] === query ? '채팅 검색' : '가게 검색'}
                        error={failedReads[0].error} onRetry={() => refetchFailedReads(queries)} retrying={fetching} />}
                    {!count && !hasError && <DataState state="empty" kind="message" title="검색 결과가 없어요." description="다른 이름이나 대화 내용으로 찾아보세요." />}
                    {groups.filter(group => group.items.length > 0).map(group => <section key={group.key} aria-label={group.label + ' 검색 결과'}>
                        <h3 className="reserve-messenger-section-label">{group.label}</h3>
                        {group.items.map(hit => {
                            const unavailable = unavailableFor(hit);
                            const key = hit.type + ':' + hit.id;
                            return <button key={key} type="button" className="reserve-messenger-row" data-search-key={key}
                                data-store-id={hit.type === 'STORE' ? hit.storeId : undefined}
                                aria-label={hit.title + ', ' + (unavailable || (hit.type === 'STORE' ? '문의 시작' : hit.type === 'MESSAGE' ? '메시지 보기' : '대화 열기'))}
                                aria-disabled={Boolean(unavailable) || !search.visible || undefined} onClick={() => choose(hit)}>
                                {hit.kind === 'support' ? <SupportAvatar className="reserve-messenger-row-icon" />
                                    : <MessengerAvatar imageSrc={hit.imageUrl} variant={hit.kind === 'store' ? 'store' : 'person'} className="reserve-messenger-row-icon" />}
                                <span className="reserve-messenger-row-copy">
                                    <span className="reserve-messenger-row-line"><strong>{hit.title}</strong></span>
                                    <span className="reserve-messenger-row-preview">{hit.description}</span>
                                    {unavailable && <span className="reserve-messenger-store-unavailable">{unavailable}</span>}
                                </span>
                            </button>;
                        })}
                    </section>)}
                    {(search.page > 0 || more) && <nav className="reserve-messenger-store-pagination" aria-label="검색 결과 페이지">
                        <Button variant="ghost-sm" disabled={search.page === 0 || fetching} onClick={() => update({ page: search.page - 1, scrollTop: 0 }, identity)}>이전</Button>
                        <span>{search.page + 1}페이지</span>
                        <Button variant="ghost-sm" disabled={!more || fetching} onClick={() => update({ page: search.page + 1, scrollTop: 0 }, identity)}>다음</Button>
                    </nav>}
                </>}
        </div>
        {navigation}
    </section>;
}
MessengerStoreSearch.propTypes = { search: PropTypes.shape({ visible: PropTypes.bool.isRequired, keyword: PropTypes.string.isRequired, page: PropTypes.number.isRequired,
    scrollTop: PropTypes.number.isRequired, origin: PropTypes.oneOf(['home', 'conversations']).isRequired, selectedStoreId: PropTypes.number,
    selectedResultKey: PropTypes.string, category: PropTypes.string }), memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    headingLevel: PropTypes.oneOf([1, 2]), inert: PropTypes.bool, navigation: PropTypes.node, onBack: PropTypes.func.isRequired, onChoose: PropTypes.func.isRequired };
