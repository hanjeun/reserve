import BenefitListSkeleton from '../common/BenefitListSkeleton';
import { StoreNewsPublicToolbarSkeleton } from '../store-news/StoreNewsSkeleton';
import useAuthStore from '../../store/useAuthStore';
import { RefreshToolbarSkeleton } from './routeSkeletonParts';

export default function BenefitsRouteSkeleton() {
    const business = useAuthStore(state => state.user?.role === 'BUSINESS');
    return <section className="reserve-benefits-page">
        <StoreNewsPublicToolbarSkeleton business={business} showRefresh={false} />
        <RefreshToolbarSkeleton search />
        <section className="reserve-benefits-news"><div className="reserve-benefits-news-content"><BenefitListSkeleton /></div></section>
    </section>;
}
