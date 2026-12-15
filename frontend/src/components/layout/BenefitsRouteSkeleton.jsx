import PropTypes from 'prop-types';
import BenefitListSkeleton from '../common/BenefitListSkeleton';
import { StoreNewsPublicToolbarSkeleton } from '../store-news/StoreNewsSkeleton';
import { readQuerySelection } from '../../utils/querySelection';
import useAuthStore from '../../store/useAuthStore';

export default function BenefitsRouteSkeleton({ search }) {
    const business = useAuthStore(state => state.user?.role === 'BUSINESS');
    const params = new URLSearchParams(search);
    return <section className="reserve-benefits-page"><StoreNewsPublicToolbarSkeleton business={business} type={readQuerySelection('newsType', params.get('newsType')) || 'ALL'} period={readQuerySelection('period', params.get('period')) === 'ALL' ? 'ALL' : 'ONGOING'} /><section className="reserve-benefits-news">
        <div className="reserve-benefits-news-content"><BenefitListSkeleton /></div>
    </section></section>;
}
BenefitsRouteSkeleton.propTypes = { search: PropTypes.string };
