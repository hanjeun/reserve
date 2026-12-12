import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import FormInput from '../common/FormInput';
import SearchSuggestions from '../common/SearchSuggestions';
import { ArcSpinner } from '../common/Loading';
import { currentSession } from '../../api/sessionScope';
import useSearchInput from '../../hooks/useSearchInput';
import { businessService } from '../../services';
import { httpStatusOf } from '../../utils/listErrorMessage';

function describeBusiness({ businessName, businessNumber, region }) {
    return {
        key: businessNumber || JSON.stringify([businessName, region]),
        title: businessName,
        detail: [region, businessNumber && '***-**-*' + businessNumber.slice(-4)].filter(Boolean).join(' · '),
    };
}

function searchMessage(error) {
    const status = httpStatusOf(error);
    if (status === 429) return '검색 한도에 도달했어요. 직접 입력할 수 있어요.';
    if (status === 503) return '검색이 잠시 지연돼요. 직접 입력할 수 있어요.';
    return '상호를 검색할 수 없어요. 직접 입력할 수 있어요.';
}

export default function BusinessNameField({ enabled, onPick, value = '', onChange, ...input }) {
    const typed = useRef(false);
    const cooldown = useRef(null);
    const [editing, setEditing] = useState(false);
    const [composing, setComposing] = useState(false);
    const [active, setActive] = useState(-1);
    const name = value.trim();
    const session = currentSession();
    const searchable = enabled && editing && !composing && name.length >= 2 && name.length <= 100 && !/[ㄱ-ㅎㅏ-ㅣ]$/.test(name);
    const { listId, listRef, debouncedQuery, moveSelection } = useSearchInput(searchable ? name : '', active, setActive);
    // 입력 도중의 문자열은 쿼리 캐시에 남기지 않는다.
    const query = searchable && debouncedQuery === name ? name : '';
    const search = useQuery({
        queryKey: ['business-verification', 'registry-search', session.epoch, query],
        enabled: Boolean(query),
        queryFn: async ({ signal }) => {
            const limit = cooldown.current;
            if (limit?.epoch === session.epoch && limit.until > Date.now()) throw limit.error;
            try {
                return await businessService.searchRegistry({ name: query, includePlaces: true }, signal);
            } catch (error) {
                const status = httpStatusOf(error);
                if (!signal.aborted && (status === 429 || status === 503)) {
                    const seconds = error.retryAfterSeconds || (status === 429 ? 60 : 5);
                    cooldown.current = { epoch: session.epoch, until: Date.now() + seconds * 1000, error };
                }
                throw error;
            }
        },
        retry: false,
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
        staleTime: 60_000,
        gcTime: 60_000,
    });
    const results = search.data;
    const open = Boolean(query && results?.length);
    const status = query && (search.isError ? searchMessage(search.error)
        : results?.length === 0 ? '검색 결과가 없어요. 직접 입력해도 돼요.' : null);
    const close = () => {
        setEditing(false);
        setActive(-1);
    };
    const pick = candidate => {
        typed.current = false;
        close();
        onPick(candidate);
    };
    const keyDown = event => {
        if (!enabled || composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' && editing) {
            event.preventDefault();
            close();
        } else if (event.key === 'Enter' && editing) {
            event.preventDefault();
            if (open && results[active]) pick(results[active]);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setEditing(true);
            if (open) moveSelection(event.key === 'ArrowDown' ? 1 : -1, results.length);
        }
    };
    return <div className="reserve-business-name">
        <FormInput {...input} value={value} placeholder="상호명" autoComplete="off"
            role={enabled ? 'combobox' : undefined} aria-autocomplete={enabled ? 'list' : undefined}
            aria-expanded={enabled ? open : undefined} aria-controls={open ? listId : undefined}
            aria-activedescendant={open && results[active] ? listId + '-' + active : undefined}
            aria-busy={search.isFetching || undefined}
            onFocus={() => { if (typed.current) setEditing(true); }}
            onChange={event => { typed.current = true; onChange(event); setActive(-1); setEditing(true); }}
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
            onKeyDown={keyDown} onBlur={() => { setComposing(false); close(); }} />
        {search.isFetching && <span className="reserve-business-search-loading"><ArcSpinner size={14} /></span>}
        <SearchSuggestions id={listId} label="사업자 검색 결과" listRef={listRef} open={open}
            active={active} onActive={setActive} results={results} onPick={pick} describe={describeBusiness} />
        {status && <p role="status" className="reserve-business-search-status">{status}</p>}
    </div>;
}
