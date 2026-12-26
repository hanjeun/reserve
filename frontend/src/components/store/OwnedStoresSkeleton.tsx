import PropTypes from 'prop-types';
import IconToolSkeleton from '../common/IconToolSkeleton';
import LoadingStatus from '../common/LoadingStatus';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from './StoreListRowSkeleton';

export default function OwnedStoresSkeleton({ view, personal = false }: { view: 'cards' | 'list'; personal?: boolean }) {
    const list = view === 'list';
    const count = personal ? 1 : 4;
    return (
        <LoadingStatus className={list ? 'reserve-store-list-rows reserve-mystore-list-rows' : 'rsv-mystore-grid'}
            aria-label={personal ? '내 공간을 불러오는 중' : '내 가게를 불러오는 중'}>
            <div style={{ display: 'contents' }} aria-hidden="true">
                {list ? <StoreListRowSkeleton count={count} className="reserve-mystore-list-row"
                    actions={<><IconToolSkeleton /><IconToolSkeleton /></>} />
                    : <StoreCardSkeleton count={count} showFavorite={false} withActions />}
            </div>
        </LoadingStatus>
    );
}

OwnedStoresSkeleton.propTypes = {
    view: PropTypes.oneOf(['cards', 'list']).isRequired,
    personal: PropTypes.bool,
};
