import React, { useEffect, useState } from 'react';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LiveUpdatesProvider from './LiveUpdatesProvider';
import { httpStatusOf } from '../../utils/listErrorMessage';
import { clearDeniedQueryData, isLiveReadQuery, isReadAccessDenied } from '../../hooks/queryReadPolicy';

/** 계정 세대마다 새 클라이언트와 하위 UI를 만든다. 이전 mutation은 옛 클라이언트만 참조한다. */
const SessionQueryProvider = ({ children, liveUpdatesEnabled = true }: React.PropsWithChildren<{ liveUpdatesEnabled?: boolean }>) => {
    const [client] = useState(() => new QueryClient({
        queryCache: new QueryCache({ onError: clearDeniedQueryData }),
        defaultOptions: {
            queries: { staleTime: 1000 * 60 * 3, gcTime: 1000 * 60 * 10,
                retry: (count, error: Error & { isServiceAdmissionRequired?: boolean }) => count < 1 && httpStatusOf(error) !== 429
                    && !isReadAccessDenied(error) && !error?.isServiceAdmissionRequired,
                refetchOnWindowFocus: false, refetchOnReconnect: query => !isLiveReadQuery(query) },
        },
    }));
    useEffect(() => () => { client.clear(); }, [client]);
    return <QueryClientProvider client={client}>
        <LiveUpdatesProvider enabled={liveUpdatesEnabled}>{children}</LiveUpdatesProvider>
    </QueryClientProvider>;
};

export default SessionQueryProvider;
