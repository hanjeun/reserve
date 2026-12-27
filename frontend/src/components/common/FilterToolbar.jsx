import React from 'react';
import PropTypes from 'prop-types';
import { Typography } from 'antd';
import FilterMenu from './FilterMenu';
import ListFilter from './ListFilter';
import RefreshButton from './RefreshButton';
import FilterToolbarSkeleton from './FilterToolbarSkeleton';
import { fontSize } from '../../styles/tokens';
import ListSearchField from './ListSearchField';
import useInitialLoading from '../../hooks/useInitialLoading';

const { Text } = Typography;

/**
 * 검색·선택·새로고침은 같은 목록 도구줄 배치를 공유한다.
 * @typedef {{
 *   selects?: readonly object[], selectorMode?: 'filter' | 'menu', count?: number | null,
 *   search?: { value?: string, onSubmit?: (text: string) => void, onChange?: import('react').ChangeEventHandler<HTMLInputElement>,
 *     disabled?: boolean, loading?: boolean, placeholder?: string, maxLength?: number },
 *   extra?: import('react').ReactNode, extraSkeleton?: import('react').ReactNode,
 *   spread?: boolean, style?: import('react').CSSProperties
 * }} ToolbarLayout
 */
/**
 * @param {ToolbarLayout & {
 *   filterLabel?: string, onApply?: (changes: Record<string, unknown>, values: Record<string, unknown>) => void,
 *   loading?: boolean, initialLoading?: boolean, onReload?: () => void, reloadDisabled?: boolean, reloadLabel?: string,
 *   autoRefreshDomain?: string
 * }} props
 */
const FilterToolbar = ({
    selects = [],
    selectorMode = 'filter',
    filterLabel = '목록 필터',
    onApply,
    count = null,
    search,
    onReload,
    reloadDisabled = false,
    reloadLabel,
    loading = false,
    initialLoading = false,
    extra,
    extraSkeleton,
    spread = false,
    style,
}) => {
    const firstLoading = useInitialLoading(initialLoading);
    const showRefresh = Boolean(onReload);
    if (firstLoading) return <FilterToolbarSkeleton selects={selects} selectorMode={selectorMode} count={count} search={search} extra={extra} extraSkeleton={extraSkeleton} spread={spread} style={style} showRefresh={showRefresh} />;
    /*
     * 새로고침 대기·스피너 수명은 RefreshButton에서 관리한다.
     */
    const reloadBtn = showRefresh ? <RefreshButton onReload={onReload} loading={loading} disabled={reloadDisabled} aria-label={reloadLabel} /> : null;

    if (selects.length > 0) {
        // 편집 대상을 바꾸는 메뉴는 목록의 필터와 구분해요.
        const keepCountAdjacent = count != null;
        const menuRow = (
            <div className="reserve-explore-filters reserve-filter-toolbar-primary" aria-label="목록 필터">
                <div className="reserve-explore-filter-controls reserve-filter-toolbar-controls">
                    {selectorMode === 'filter' ? <ListFilter selects={selects} label={filterLabel} onApply={onApply} />
                        : selects.map((select, index) => (
                        <FilterMenu
                            key={select.key ?? select.placeholder ?? select.ariaLabel ?? index}
                            appearance="plain"
                            value={select.value}
                            onChange={select.onChange}
                            options={select.options}
                            disabled={select.disabled}
                            loading={Boolean(select.loading)}
                            aria-label={select.ariaLabel ?? select.placeholder ?? '목록 필터'}
                            className={select.className}
                            style={{
                                width: keepCountAdjacent || select.fitContent ? 'fit-content' : `min(${select.width ?? 168}px, ${select.mobileWidth ?? 128}px + 10vw)`,
                                maxWidth: `min(${select.width ?? 168}px, ${select.mobileWidth ?? 128}px + 10vw)`,
                                flex: keepCountAdjacent || select.fitContent ? '0 1 auto' : undefined,
                                flexShrink: keepCountAdjacent || select.fitContent ? undefined : 1,
                            }}
                        />
                    ))}
                    {count != null && (
                        <Text className="reserve-filter-toolbar-count" type="secondary">
                            {count.toLocaleString('ko-KR')}건
                        </Text>
                    )}
                    {extra && <div className="reserve-filter-toolbar-extra">{extra}</div>}
                </div>
                {!search && showRefresh && <div className="reserve-filter-toolbar-refresh">{reloadBtn}</div>}
            </div>
        );

        return (
            <div className="reserve-filter-toolbar" style={style}>
                {menuRow}
                {search && (
                    <div className="reserve-filter-toolbar-secondary">
                        <ListSearchField {...search} />
                        {showRefresh && <div className="reserve-filter-toolbar-refresh">{reloadBtn}</div>}
                    </div>
                )}
            </div>
        );
    }

    /* 선택 메뉴가 없으면 검색·새로고침을 한 줄에 둔다. */
    return (
        <div className="reserve-filter-toolbar" style={style}>
            {/*
             * 목록 검색과 건수·새로고침의 배치를 같은 관문에서 유지한다.
             */}
            <div className={`reserve-filter-toolbar-secondary${spread ? ' reserve-filter-toolbar-secondary--spread' : ''}${!search && !extra ? ' reserve-filter-toolbar-secondary--refresh-only' : ''}`}>
                {extra}
                {search && (
                    <ListSearchField {...search} />
                )}
                {count != null && (
                    <Text type="secondary" style={{ fontSize: fontSize.sm, alignSelf: 'center', whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {count}건
                    </Text>
                )}
                {showRefresh && <div className="reserve-filter-toolbar-refresh">{reloadBtn}</div>}
            </div>
        </div>
    );
};

FilterToolbar.propTypes = {
    selectorMode: PropTypes.oneOf(['filter', 'menu']),
    filterLabel: PropTypes.string,
    onApply: PropTypes.func,
    selects: PropTypes.arrayOf(PropTypes.shape({
        value: PropTypes.any,
        defaultValue: PropTypes.any,
        icon: PropTypes.node,
        extra: PropTypes.node,
        onChange: PropTypes.func,
        onSubmit: PropTypes.func,
        maxLength: PropTypes.number,
        options: PropTypes.array,
        key: PropTypes.string,
        width: PropTypes.number,
        mobileWidth: PropTypes.number,
        disabled: PropTypes.bool,
        placeholder: PropTypes.string,
        ariaLabel: PropTypes.string,
        className: PropTypes.string,
        fitContent: PropTypes.bool,
    })),
    count: PropTypes.number,
    search: PropTypes.shape({
        loading: PropTypes.bool,
        placeholder: PropTypes.string,
        value: PropTypes.string,
        onChange: PropTypes.func,
        disabled: PropTypes.bool,
    }),
    onReload: PropTypes.func,
    reloadDisabled: PropTypes.bool,
    reloadLabel: PropTypes.string,
    loading: PropTypes.bool,
    initialLoading: PropTypes.bool,
    autoRefreshDomain: PropTypes.string,
    extra: PropTypes.node,
    extraSkeleton: PropTypes.node,
    spread: PropTypes.bool,
    style: PropTypes.object,
};

export default FilterToolbar;
