import PropTypes from 'prop-types';
import { storeRowPhotoSize, type StorePhoto } from '../../utils/imageDimensions';
import Bone from '../common/Bone';

type StoreListRowSkeletonProps = {
    count?: number;
    stores?: StorePhoto[];
    className?: string;
    metadata?: React.ReactNode;
    actions?: React.ReactNode;
    extraTools?: React.ReactNode;
    showFavorite?: boolean;
    compact?: boolean;
    pageLoading?: boolean;
};

export default function StoreListRowSkeleton({ count = 12, stores, className, metadata, actions, extraTools, showFavorite = true, compact = false, pageLoading = true }: StoreListRowSkeletonProps) {
    return Array.from({ length: count }, (_, index) => (
        <div className={['reserve-store-list-row reserve-store-list-row-skeleton', className].filter(Boolean).join(' ')} key={`store-row-skeleton-${index}`} aria-hidden="true">
            <div className="reserve-store-list-row-link">
                <div className="reserve-store-list-row-image"><Bone height="100%" borderRadius={0} pageLoading={pageLoading} style={storeRowPhotoSize(stores?.[index]) ?? undefined} /></div>
                <div className="reserve-store-list-row-body">
                    <Bone width="55%" height={20} pageLoading={pageLoading} />
                    <Bone width="86%" height={compact ? 14 : 18} pageLoading={pageLoading} />
                    {!compact && <div className="reserve-store-list-row-meta">
                        <Bone width={72} height={16} pageLoading={pageLoading} />
                        <Bone width="28%" height={16} pageLoading={pageLoading} />
                    </div>}
                    {metadata}
                </div>
            </div>
            {actions ? <div className="reserve-list-row-actions">{actions}</div> : <div className={`reserve-store-list-row-favorite${extraTools ? ' reserve-store-list-row-favorite--with-tools' : ''}`}>
                {showFavorite && (extraTools
                    ? <span className="reserve-icon-tool reserve-icon-tool--skeleton"><Bone width={20} height={20} pageLoading={pageLoading} /></span>
                    : <Bone width={20} height={20} pageLoading={pageLoading} />)}
                {extraTools}
            </div>}
        </div>
    ));
}

StoreListRowSkeleton.propTypes = {
    count: PropTypes.number, stores: PropTypes.arrayOf(PropTypes.object), className: PropTypes.string, metadata: PropTypes.node, actions: PropTypes.node, extraTools: PropTypes.node,
    showFavorite: PropTypes.bool, compact: PropTypes.bool, pageLoading: PropTypes.bool,
};
