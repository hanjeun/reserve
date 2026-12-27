import PropTypes from 'prop-types';
import { SkeletonPageTitle as PageTitle, SkeletonPageDescription as PageDescription } from '../common/PageTypography';
import SkeletonText from '../common/SkeletonText';
import { useSegmentedClassName } from '../common/segmentedStyle';
import ListingControlsSkeleton from '../common/ListingControlsSkeleton';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';
import { reservationSkeletonFilters } from './reservationSkeletonFilters';
import IconToolSkeleton from '../common/IconToolSkeleton';
import useLiveUpdatesStatus from '../../hooks/useLiveUpdatesStatus';

// 목록형 청크 로딩 뼈대가 함께 쓰는 제목·도구줄 조각. 앱 셸 청크에 들어가는 가벼운 부품만 둔다
// (페이지별 큰 뼈대는 RouteSkeletonPages — 별도 청크).

export function ListingHeader({ title, description, marginBottom }) {
    return <div className="reserve-listing-heading" style={{ marginBottom }}>
        <PageTitle>{title}</PageTitle>
        {description && <PageDescription>{description}</PageDescription>}
    </div>;
}
ListingHeader.propTypes = { title: PropTypes.string.isRequired, description: PropTypes.string, marginBottom: PropTypes.number };

const RESERVATION_FILTERS = reservationSkeletonFilters();

export function ListingToolbarSkeleton({ filters = RESERVATION_FILTERS, count = 0, region = false, className = 'reserve-reservation-filters' }) {
    return <ListingControlsSkeleton filters={filters} count={count} region={region} className={className} />;
}
ListingToolbarSkeleton.propTypes = { filters: PropTypes.array, count: PropTypes.number, region: PropTypes.bool, className: PropTypes.string };

/** @param {{ search?: boolean, viewControl?: boolean, autoRefreshDomain?: string }} props */
export function RefreshToolbarSkeleton({ search = false, viewControl = false, autoRefreshDomain }) {
    const live = useLiveUpdatesStatus();
    return <FilterToolbarSkeleton search={search ? {} : undefined}
        extra={viewControl ? <IconToolSkeleton /> : undefined}
        extraSkeleton={viewControl ? <IconToolSkeleton /> : undefined} spread={viewControl}
        showRefresh={!live.domains.includes(autoRefreshDomain)} />;
}
RefreshToolbarSkeleton.propTypes = { search: PropTypes.bool, viewControl: PropTypes.bool, autoRefreshDomain: PropTypes.string };

export function SegmentedControlSkeleton({ options, value, block = false }) {
    const groupClass = useSegmentedClassName('reserve-segmented--skeleton');
    return <div className={groupClass} aria-hidden="true"
        style={{ display: 'flex', flexWrap: 'nowrap', gap: 8, width: block ? '100%' : undefined }}>
        {options.map(option => <span key={option.value}
            className={`reserve-segmented-btn${option.value === value ? ' reserve-segmented-btn--active' : ''}`}
            style={block ? { flex: 1 } : undefined}>
            <SkeletonText>{option.label}</SkeletonText>
        </span>)}
    </div>;
}
SegmentedControlSkeleton.propTypes = {
    options: PropTypes.arrayOf(PropTypes.shape({
        value: PropTypes.string.isRequired, label: PropTypes.string.isRequired,
    })).isRequired,
    value: PropTypes.string,
    block: PropTypes.bool,
};

