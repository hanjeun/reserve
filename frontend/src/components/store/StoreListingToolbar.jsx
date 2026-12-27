import PropTypes from 'prop-types';
import { EnvironmentOutlined } from '../common/icons';
import ListFilter from '../common/ListFilter';
import Tooltip from '../common/Tooltip';
import ListingControlsSkeleton from '../common/ListingControlsSkeleton';
import ListingCount from '../common/ListingCount';
import StoreListViewToggle from './StoreListViewToggle';
import { SERVICE_DOMAIN_FILTER_OPTIONS } from '../../constants';
import { formatRegionLabel } from '../../constants/regions';

/** 공개 탐색과 내 가게 관리가 공유하는 목록 조작 화면. 데이터와 정렬 규칙은 각 화면이 소유한다. */
export default function StoreListingToolbar({
    view, onViewChange, region, regionOpen, onRegionOpen,
    domain, sort, onApply, sortOptions,
    count, countLabel = '가게', countUnavailable = false, disabled = false, initialLoading = false, sortDisabled = false, sortLoading = false,
    label = '가게 목록 필터', className = '', onAnimationEnd,
}) {
    const regionLabel = region ? formatRegionLabel(region) : '전체 지역';
    const selects = [
        { key: 'domain', ariaLabel: '서비스 분야', value: domain, options: SERVICE_DOMAIN_FILTER_OPTIONS },
        { key: 'sort', ariaLabel: '가게 정렬', value: sort, options: sortOptions, disabled: sortDisabled, loading: sortLoading },
    ];
    if (initialLoading) return <ListingControlsSkeleton count={count} region={Boolean(onRegionOpen)} className={className}
        onAnimationEnd={onAnimationEnd} filters={selects} />;

    return (
        <div
            className={['reserve-explore-filters', className].filter(Boolean).join(' ')}
            aria-label={label}
            onAnimationEnd={onAnimationEnd}
        >
            <StoreListViewToggle view={view} onChange={onViewChange} disabled={disabled} />
            {(count != null || countUnavailable) && <ListingCount>
                {countUnavailable ? '목록 확인 필요' : `${count.toLocaleString('ko-KR')}개 ${countLabel}`}
            </ListingCount>}
            <div className="reserve-explore-filter-controls">
                {onRegionOpen && <Tooltip title={`지역 필터, ${regionLabel}`} disabled={regionOpen}><button
                    type="button"
                    className={['reserve-explore-region-trigger', region ? 'is-active' : ''].filter(Boolean).join(' ')}
                    aria-haspopup="dialog"
                    aria-expanded={regionOpen}
                    aria-label={`지역 필터, ${regionLabel}`}
                    disabled={disabled}
                    aria-busy={disabled || undefined}
                    onClick={onRegionOpen}
                >
                    <EnvironmentOutlined aria-hidden="true" />
                </button></Tooltip>}
                <ListFilter label={label} selects={selects} onApply={onApply} disabled={disabled} />
            </div>
        </div>
    );
}

StoreListingToolbar.propTypes = {
    view: PropTypes.oneOf(['cards', 'list']).isRequired,
    onViewChange: PropTypes.func.isRequired,
    region: PropTypes.string,
    regionOpen: PropTypes.bool,
    onRegionOpen: PropTypes.func,
    domain: PropTypes.string,
    sort: PropTypes.string.isRequired,
    onApply: PropTypes.func.isRequired,
    sortOptions: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string.isRequired, label: PropTypes.node.isRequired })).isRequired,
    count: PropTypes.number,
    countLabel: PropTypes.string,
    countUnavailable: PropTypes.bool,
    disabled: PropTypes.bool,
    initialLoading: PropTypes.bool,
    sortDisabled: PropTypes.bool,
    sortLoading: PropTypes.bool,
    label: PropTypes.string,
    className: PropTypes.string,
    onAnimationEnd: PropTypes.func,
};
