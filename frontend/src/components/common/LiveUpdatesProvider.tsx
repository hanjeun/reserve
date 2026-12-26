import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import useAuthStore from '../../store/useAuthStore';
import { LiveUpdatesContext } from '../../hooks/useLiveUpdatesStatus';

const LiveUpdatesConnection = lazy(() => import('./LiveUpdatesConnection'));
const DISCONNECTED = { connected: false, domains: [] };

export default function LiveUpdatesProvider({ children, enabled = true }: { children?: React.ReactNode; enabled?: boolean }) {
    const restoring = useAuthStore(state => state.authRestoring);
    const [status, setStatus] = useState(DISCONNECTED);
    const capacityRef = useRef({ scope: null, until: 0, failures: 0 });
    const connecting = enabled && !restoring;
    const value = useMemo(() => ({ present: true, ...(connecting ? status : DISCONNECTED) }), [connecting, status]);
    return <LiveUpdatesContext.Provider value={value}>
        {children}
        {connecting && <Suspense fallback={null}><LiveUpdatesConnection setStatus={setStatus} capacityRef={capacityRef} /></Suspense>}
    </LiveUpdatesContext.Provider>;
}

LiveUpdatesProvider.propTypes = { children: PropTypes.node, enabled: PropTypes.bool };
