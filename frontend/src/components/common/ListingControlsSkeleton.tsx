import PropTypes from 'prop-types';
import Bone from './Bone';
import IconToolSkeleton from './IconToolSkeleton';

/** 보기 왼쪽, 지역·가게·상태·정렬 오른쪽인 목록 도구줄의 공통 골격. */
type ListingControlsSkeletonProps = {
    filters?: readonly unknown[];
    count?: number;
    region?: boolean;
    className?: string;
    onAnimationEnd?: React.AnimationEventHandler<HTMLDivElement>;
};

export default function ListingControlsSkeleton({ filters, count, region = false, className, onAnimationEnd }: ListingControlsSkeletonProps) {
    return <div className={['reserve-explore-filters', className].filter(Boolean).join(' ')} aria-hidden="true" onAnimationEnd={onAnimationEnd}>
        <IconToolSkeleton />
        {count != null && <Bone width={58} height={16} />}
        <div className="reserve-explore-filter-controls">
            {region && <IconToolSkeleton kind="navigation" />}
            {filters?.length !== 0 && <IconToolSkeleton />}
        </div>
    </div>;
}
ListingControlsSkeleton.propTypes = {
    filters: PropTypes.array, count: PropTypes.number, region: PropTypes.bool,
    className: PropTypes.string, onAnimationEnd: PropTypes.func,
};
