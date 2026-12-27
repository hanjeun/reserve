import { WaitingPageSkeleton } from './WaitingPageSkeleton';
import { resolveViewMode } from '../../utils/viewMode';

export default function WaitingRouteSkeleton({ pathname = '/waiting', search = '' }: { pathname?: string; search?: string }) {
    const params = new URLSearchParams(search);
    return <WaitingPageSkeleton view={resolveViewMode(pathname, params, 'cards')} />;
}
