import Bone from '../common/Bone';
import PropTypes from 'prop-types';
import IconToolSkeleton from '../common/IconToolSkeleton';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';

export function StoreNewsActionSkeleton({ manage = false }: { manage?: boolean }) {
    return <span className="reserve-store-news-actions" aria-hidden="true">
        <IconToolSkeleton />
        {manage && <IconToolSkeleton />}
    </span>;
}
StoreNewsActionSkeleton.propTypes = { manage: PropTypes.bool };

export function StoreNewsPublicToolbarSkeleton({ business = false, showRefresh = true }: { business?: boolean; showRefresh?: boolean }) {
    return <div className="reserve-explore-filters reserve-store-news-toolbar" aria-hidden="true">
        {business && <StoreNewsActionSkeleton manage />}
        <span className="reserve-explore-count"><Bone width={52} height={16} /></span>
        <div className="reserve-explore-filter-controls">
            <IconToolSkeleton />
            {showRefresh && <IconToolSkeleton />}
        </div>
    </div>;
}
StoreNewsPublicToolbarSkeleton.propTypes = { business: PropTypes.bool, showRefresh: PropTypes.bool };

export default function StoreNewsSkeleton({ contentOnly = false, showRefresh = true, view = 'list' }: { contentOnly?: boolean; showRefresh?: boolean; view?: 'list' | 'cards' }) {
    return <section className="reserve-store-news-management" aria-label="내 가게 소식을 불러오는 중" aria-busy="true">
        {!contentOnly && <>
            <div className="reserve-explore-filters reserve-store-news-manage-toolbar" aria-hidden="true">
                <div className="reserve-store-news-actions">
                    <IconToolSkeleton /><IconToolSkeleton /><IconToolSkeleton />
                    <span className="reserve-explore-count"><Bone width={52} height={16} /></span>
                </div>
                <div className="reserve-explore-filter-controls">
                    <IconToolSkeleton />{showRefresh && <IconToolSkeleton />}</div></div></>}
        <div className={view === 'cards' ? 'rsv-mystore-grid' : 'reserve-store-list-rows'} aria-hidden="true">
            {view === 'cards' ? <StoreCardSkeleton count={3} showFavorite={false} withActions />
                : <StoreListRowSkeleton count={3} className="reserve-mystore-list-row" showFavorite={false}
                    extraTools={[0, 1, 2].map(key => <IconToolSkeleton key={key} />)} />}
        </div>
    </section>;
}
StoreNewsSkeleton.propTypes = { contentOnly: PropTypes.bool, showRefresh: PropTypes.bool, view: PropTypes.oneOf(['list', 'cards']) };
