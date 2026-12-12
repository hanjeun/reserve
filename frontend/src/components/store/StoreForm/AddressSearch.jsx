import React, { useReducer, useState, useRef, useEffect, useCallback, useId } from 'react';
import PropTypes from 'prop-types';
import { EnvironmentOutlined } from '../../common/icons';
import api from '../../../api/axios';
import useSearchInput from '../../../hooks/useSearchInput';
import SearchSuggestions from '../../common/SearchSuggestions';
import { colors, field, fontSize, radius, heights } from '../../../styles/tokens';
import { animation } from '../../../styles/tokens/animations';
import useExitAnimation from '../../../hooks/useExitAnimation';
import { ArcSpinner } from '../../common/Loading';
import DataState from '../../common/DataState';
import { API_ENDPOINTS } from '../../../constants';

function describeAddress(doc) {
    const road = doc.road_address?.address_name;
    const jibun = doc.address?.address_name ?? doc.address_name;
    return {
        key: road || jibun,
        title: road || jibun,
        note: doc.road_address?.zone_no,
        detail: road && jibun ? '지번 ' + jibun : '',
    };
}

const initialState = {
    query: '',
    detail: '',
    zipCode: '',
    selected: false,
    results: [],
    open: false,
    loading: false,
    searchStatus: 'idle',
    activeIdx: -1,
    // 기존 값은 그대로 표시하고 직접 고른 주소에만 등장 효과를 적용한다.
    animateSection: false,
};

function reducer(state, action) {
    switch (action.type) {
        case 'RESET_FOR_VALUE':
            // value prop 주입(부모 폼 초기화) — 이미 있던 값이므로 애니메이션 없이.
            return { ...state, query: action.query, selected: true, results: [], open: false, loading: false, searchStatus: 'idle', activeIdx: -1, animateSection: false };
        case 'CLEAR_ALL':
            return { ...initialState };
        case 'SET_ZIPCODE':
            // 초기 프리필 — 애니메이션 없이 바로 표시.
            return { ...state, zipCode: action.zipCode, animateSection: false };
        case 'SET_DETAIL_VALUE':
            return { ...state, detail: action.detail };
        case 'SEARCH_LOADING':
            return { ...state, results: [], open: false, activeIdx: -1, loading: true, searchStatus: 'loading' };
        case 'SEARCH_RESULTS':
            return { ...state, results: action.results, open: action.results.length > 0, activeIdx: action.results.length > 0 ? 0 : -1, loading: false, searchStatus: 'success' };
        case 'SEARCH_EMPTY':
            return { ...state, results: [], open: false, activeIdx: -1, loading: false, searchStatus: 'idle' };
        case 'SEARCH_ERROR':
            return { ...state, results: [], open: false, activeIdx: -1, loading: false, searchStatus: 'error' };
        case 'QUERY_CHANGE':
            // 주소를 다시 입력할 때 이전 주소의 우편번호와 상세주소도 함께 비운다.
            return {
                ...state,
                query: action.value,
                selected: false,
                results: [], open: false, activeIdx: -1, loading: false, searchStatus: 'idle',
                ...(action.wasSelected ? { zipCode: '', detail: '' } : {}),
            };
        case 'DETAIL_CHANGE':
            return { ...state, detail: action.value };
        case 'SELECT_RESULT':
            return {
                ...state,
                query: action.road, zipCode: action.zone, detail: action.building,
                selected: true, results: [], open: false, activeIdx: -1,
                loading: false, searchStatus: 'idle',
                animateSection: true,
            };
        case 'CLOSE_DROPDOWN':
            return { ...state, open: false };
        case 'OPEN_IF_RESULTS':
            return state.results.length > 0 ? { ...state, open: true } : state;
        case 'SET_ACTIVE_IDX':
            return { ...state, activeIdx: action.idx };
        default:
            return state;
    }
}

// id prop: Form.Item이 label for 연결을 위해 주입 — 메인 input에 전달
const AddressSearch = ({ id, value = '', zipCode: zipCodeProp = '', addressDetail: addressDetailProp = '', onChange, onMeta, onDetailChange, placeholder = '도로명 또는 지번 주소를 검색하세요' }) => {
    const [state, dispatch] = useReducer(reducer, initialState);
    const [activeField, setActiveField] = useState(/** @type {'query' | 'detail' | null} */ (null));

    const containerRef   = useRef(null);
    const detailRef      = useRef(null);
    const isEditMode     = useRef(false);
    // search()는 useCallback([]) 로 고정되어 클로저가 최초 상태를 캡처하므로,
    // 매 검색 시점의 최신 selected 값을 동기적으로 읽기 위한 ref 미러 (state.selected와 effect로 동기화)
    const selectedRef    = useRef(false);
    const queryRef       = useRef('');
    const searchRequestRef = useRef(0);
    const searchStatusId = useId();
    const composing = useRef(false);
    const touchState     = useRef({ startX: 0, scrollStart: 0 });
    const setActive = idx => dispatch({ type: 'SET_ACTIVE_IDX', idx });
    const { debouncedQuery, listId, listRef, moveSelection } = useSearchInput(state.query, state.activeIdx, setActive);
    const resultsVisible = state.open && state.results.length > 0;
    const sectionOpen = state.selected || !!state.zipCode;
    const { shouldRender: sectionShouldRender, isClosing: sectionClosing } = useExitAnimation(sectionOpen, 200);
    // 닫힘 모션 중에는 지우기 전 값을 표시한다.
    const [lastSection, setLastSection] = useState({ zipCode: '', detail: '' });
    if (sectionOpen && (lastSection.zipCode !== state.zipCode || lastSection.detail !== state.detail)) {
        setLastSection({ zipCode: state.zipCode, detail: state.detail });
    }
    const section = sectionClosing ? lastSection : { zipCode: state.zipCode, detail: state.detail };

    useEffect(() => { selectedRef.current = state.selected; }, [state.selected]);

    useEffect(() => {
        searchRequestRef.current += 1;
        queryRef.current = value?.trim() || '';
        selectedRef.current = !!value?.trim();
        if (value?.trim()) {
            dispatch({ type: 'RESET_FOR_VALUE', query: value.trim() });
            isEditMode.current = true;
        } else {
            dispatch({ type: 'CLEAR_ALL' });
            isEditMode.current = false;
        }
    }, [value]);

    // 서버값과 복원 초안을 동기화하며 빈 문자열도 반영한다.
    // 초기화·재선택 시 이전 우편번호를 함께 폐기한다.
    useEffect(() => {
        if (zipCodeProp !== state.zipCode) dispatch({ type: 'SET_ZIPCODE', zipCode: zipCodeProp });
    }, [state.zipCode, zipCodeProp]);
    useEffect(() => {
        if (addressDetailProp !== state.detail) dispatch({ type: 'SET_DETAIL_VALUE', detail: addressDetailProp });
    }, [addressDetailProp, state.detail]);

    const emitChange = useCallback((road) => { onChange?.(road); }, [onChange]);

    const search = useCallback(async (q) => {
        const query = q?.trim() || '';
        if (query !== queryRef.current.trim()) return;
        const requestId = ++searchRequestRef.current;
        if (query.length < 3 || selectedRef.current) {
            if (!selectedRef.current) dispatch({ type: 'SEARCH_EMPTY' });
            return;
        }
        dispatch({ type: 'SEARCH_LOADING' });
        try {
            const data = await api.get(API_ENDPOINTS.ADDRESS.SEARCH, { params: { query } });
            if (requestId !== searchRequestRef.current || selectedRef.current) return;
            const docs = data?.documents ?? [];
            if (!Array.isArray(docs)) throw new Error('Invalid address results');
            dispatch({ type: 'SEARCH_RESULTS', results: docs });
        } catch {
            if (requestId !== searchRequestRef.current || selectedRef.current) return;
            dispatch({ type: 'SEARCH_ERROR' });
        }
    }, []);

    useEffect(() => { void search(debouncedQuery); }, [debouncedQuery, search]);
    useEffect(() => () => { searchRequestRef.current += 1; }, []);

    useEffect(() => {
        const handler = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) dispatch({ type: 'CLOSE_DROPDOWN' });
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    useEffect(() => {
        if (state.selected && !isEditMode.current && detailRef.current) {
            setTimeout(() => detailRef.current?.focus(), 80);
        }
    }, [state.selected]);

    const handleSelect = (doc) => {
        if (!state.open || !state.results.includes(doc)) return;
        searchRequestRef.current += 1;
        selectedRef.current = true;
        const road     = doc?.road_address?.address_name || doc?.address?.address_name || doc?.address_name;
        const zone     = doc?.road_address?.zone_no || '';
        const building = doc?.road_address?.building_name || '';
        const lat      = Number.parseFloat(doc?.y);
        const lng      = Number.parseFloat(doc?.x);
        dispatch({ type: 'SELECT_RESULT', road, zone, building });
        isEditMode.current = false;
        emitChange(road);
        onMeta?.({ zipCode: zone, addressDetail: building, latitude: lat, longitude: lng });
    };

    const handleQueryChange = (e) => {
        const v = e.target.value;
        searchRequestRef.current += 1;
        queryRef.current = v;
        // 단순 포커스 이동으로 주소·우편번호·좌표를 초기화하지 않는다.

        const wasSelected = selectedRef.current;
        selectedRef.current = false;
        if (wasSelected) {
            onMeta?.({ zipCode: '', addressDetail: '', latitude: null, longitude: null });
            isEditMode.current = false;
        }
        dispatch({ type: 'QUERY_CHANGE', value: v, wasSelected });
        if (!v) onChange?.('');
    };

    // 상위 폼에도 상세주소를 전달해 화면과 제출 값이 어긋나지 않게 한다.
    const handleDetailChange = (e) => {
        const v = e.target.value;
        dispatch({ type: 'DETAIL_CHANGE', value: v });
        onDetailChange?.(v);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') e.preventDefault();
        if (!state.open || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            moveSelection(e.key === 'ArrowDown' ? 1 : -1, state.results.length);
        } else if (e.key === 'Enter' && state.results.length > 0) {
            handleSelect(state.results[Math.max(state.activeIdx, 0)]);
        } else if (e.key === 'Escape') dispatch({ type: 'CLOSE_DROPDOWN' });
    };

    const boxStyle = (isFocused) => ({
        display: 'flex', alignItems: 'center',
        background: field.bg,
        border: isFocused ? `1px solid ${colors.gray[500]}` : field.border,
        borderRadius: radius.lg,
        boxSizing: 'border-box',
        padding: '0 12px', height: heights.input,
        transition: 'border-color 0.2s',
    });

    // 우편번호·상세주소 섹션 애니메이션 — 닫히는 중 / 직접 선택해 열림 / 프리필(애니메이션 없음)
    let sectionAnimation = 'none';
    if (sectionClosing) sectionAnimation = animation.slideUpOut;
    else if (state.animateSection) sectionAnimation = animation.slideUpIn;

    return (
        <div ref={containerRef} style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>

            <div style={{ position: 'relative' }}>
                <div className="reserve-store-form-address-box" style={boxStyle(activeField === 'query')}>
                    <EnvironmentOutlined style={{ color: state.selected ? colors.primary.main : colors.text.tertiary, fontSize: 14, marginRight: 8, flexShrink: 0, transition: 'color 0.2s' }} />
                    {/* id: Form.Item label for 연결 / name: 브라우저 자동완성 식별 */}
                    <input
                        id={id}
                        name={id || 'address'}
                        className="reserve-address-input"
                        autoComplete="off"
                        aria-label="주소"
                        aria-autocomplete="list"
                        aria-controls={resultsVisible ? listId : undefined}
                        aria-activedescendant={resultsVisible && state.activeIdx >= 0 ? `${listId}-${state.activeIdx}` : undefined}
                        aria-busy={state.loading}
                        aria-describedby={state.searchStatus === 'error' || (state.searchStatus === 'success' && state.results.length === 0) ? searchStatusId : undefined}
                        value={state.query}
                        onChange={handleQueryChange}
                        onKeyDown={handleKeyDown}
                        onCompositionStart={() => { composing.current = true; }}
                        onCompositionEnd={() => { composing.current = false; }}
                        onFocus={() => {
                            setActiveField('query');
                            if (!selectedRef.current && state.results.length > 0) {
                                dispatch({ type: 'OPEN_IF_RESULTS' });
                            }
                        }}
                        onBlur={() => {
                            composing.current = false;
                            setActiveField(null);
                            dispatch({ type: 'CLOSE_DROPDOWN' });
                        }}
                        placeholder={placeholder}
                        style={{
                            flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent',
                            fontSize: fontSize.lg, color: colors.text.primary,
                            fontFamily: 'inherit', cursor: 'text',
                        }}
                    />
                    {state.loading && (
                        <ArcSpinner size={14} stroke={7} color={colors.primary.main} track={colors.border.light} />
                    )}
                </div>

                <SearchSuggestions id={listId} label="주소 검색 결과" listRef={listRef}
                    open={resultsVisible} results={state.results} active={state.activeIdx}
                    onActive={setActive} onPick={handleSelect} describe={describeAddress}
                    icon={<EnvironmentOutlined style={{ color: colors.primary.main, marginTop: 3, flexShrink: 0, fontSize: 13 }} />} />
            </div>

            {state.searchStatus === 'error' && (
                <DataState id={searchStatusId} state="error" title="주소 검색에 실패했어요."
                    onRetry={() => search(state.query)} compact />
            )}
            {state.searchStatus === 'success' && state.results.length === 0 && (
                <p style={{ margin: 0, fontSize: fontSize.sm, color: colors.text.tertiary }}><output id={searchStatusId}>검색 결과가 없어요. 도로명이나 지번을 확인해 주세요.</output></p>
            )}

            {sectionShouldRender && (
                <div inert={!sectionOpen || undefined} style={{
                    display: 'flex', gap: 8, minWidth: 0, width: '100%',
                    animation: sectionAnimation,
                }}>
                    {section.zipCode && (
                        // 우편번호: readOnly → div 기반 터치 스크롤 컨테이너
                        <div className="reserve-store-form-address-box" style={{ ...boxStyle(false), width: 82, flexShrink: 0, cursor: 'default', overflow: 'hidden' }}>
                            <div style={{
                                width: '100%',
                                overflowX: 'auto', whiteSpace: 'nowrap', scrollbarWidth: 'none',
                                msOverflowStyle: 'none', WebkitOverflowScrolling: 'touch',
                                fontSize: fontSize.lg,
                                color: colors.text.primary,
                                fontFamily: 'inherit', userSelect: 'none', textAlign: 'center',
                            }}>
                                {section.zipCode}
                            </div>
                        </div>
                    )}
                    {/* 상세주소: 터치 드래그로 스크롤 — onTouchStart/Move로 scrollLeft 조작 */}
                    <div
                        className="reserve-store-form-address-box"
                        style={{ ...boxStyle(activeField === 'detail'), flex: 1, minWidth: 0, overflow: 'hidden', touchAction: 'pan-y' }}
                        onTouchStart={(e) => {
                            touchState.current.startX = e.touches[0].clientX;
                            touchState.current.scrollStart = detailRef.current?.scrollLeft || 0;
                        }}
                        onTouchMove={(e) => {
                            if (!detailRef.current || touchState.current.startX == null) return;
                            const dx = touchState.current.startX - e.touches[0].clientX;
                            detailRef.current.scrollLeft = (touchState.current.scrollStart ?? 0) + dx;
                        }}
                    >
                        <input
                            ref={detailRef}
                            className="reserve-address-input"
                            aria-label="상세주소"
                            autoComplete="off"
                            value={section.detail}
                            onChange={handleDetailChange}
                            onFocus={() => setActiveField('detail')}
                            onBlur={() => setActiveField(null)}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                            placeholder="상세주소 (동, 호수 등)"
                            style={{
                                flex: 1, minWidth: 0, width: '100%', border: 'none', outline: 'none', background: 'transparent',
                                fontSize: fontSize.lg, color: colors.text.primary, fontFamily: 'inherit',
                                overflowX: 'auto', whiteSpace: 'nowrap',
                            }}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};

AddressSearch.propTypes = {
    id:             PropTypes.string,
    value:          PropTypes.string,
    zipCode:        PropTypes.string,
    addressDetail:  PropTypes.string,
    onChange:       PropTypes.func,
    onMeta:         PropTypes.func,
    onDetailChange: PropTypes.func,
    placeholder:    PropTypes.string,
};

export default AddressSearch;
