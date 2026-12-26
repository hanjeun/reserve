import { useCallback, useEffect, useState } from 'react';
import { useQueryClient, type QueryFilters } from '@tanstack/react-query';
import InfoHint from '../common/InfoHint';
import useLiveUpdatesStatus from '../../hooks/useLiveUpdatesStatus';
import { storeKeys } from '../../hooks/queryKeys';

import type { WaitingStore } from '../../services/waitingService';

type Props = { store: Partial<Omit<WaitingStore, 'id'>> & { id?: string | number }; detail?: boolean };

export default function WaitingStoreSummary({ store, detail = false }: Props) {
    const client = useQueryClient();
    const live = useLiveUpdatesStatus();
    const [open, setOpen] = useState(false);
    const { id, publicId } = store;
    const refresh = useCallback(() => {
        const target: QueryFilters = detail
            ? { queryKey: storeKeys.all(), predicate: ({ queryKey }) => queryKey.length === 3 && queryKey[1] === 'detail'
                && [String(id), publicId].includes(String(queryKey[2])) }
            : { queryKey: ['waiting-stores'] };
        if (live.present) {
            const current = client.getQueryCache().findAll({ ...target, type: 'active' });
            if (!current.some(query => query.isStaleByTime(5000))) return;
        }
        void client.invalidateQueries(target, { cancelRefetch: false });
    }, [client, detail, id, publicId, live.present]);
    const onOpenChange = useCallback((visible: boolean) => {
        setOpen(visible);
        if (visible) refresh();
    }, [refresh]);
    // 공통 갱신이 없는 화면에서만 열린 도움말의 타이머를 사용해요.
    const domains: readonly string[] = live.domains;
    const standalone = !live.present && !(live.connected && domains.includes(detail ? 'STORE' : 'WAITING'));
    useEffect(() => {
        if (!open || !standalone) return undefined;
        const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 5000);
        return () => window.clearInterval(timer);
    }, [open, standalone, refresh]);
    const mode = store.waitingIntakeMode;
    const state = store.waitingPaused ? 'paused' : mode === 'ONSITE' ? 'onsite' : 'open';
    const label = state === 'paused' ? '접수 중지' : state === 'onsite' ? '현장 접수만 가능' : '접수 가능';
    const teams = store.waitingTeams;
    const known = typeof teams === 'number' && Number.isSafeInteger(teams) && teams >= 0;
    const count = known ? `대기 ${teams.toLocaleString('ko-KR')}팀` : '대기 팀 수 확인 중';
    return (
        <InfoHint label={`웨이팅 정보: ${label}, ${count}`} onOpenChange={onOpenChange}>
            <span>{label}</span>
            <span className="reserve-waiting-store-count" aria-live="polite">{count}</span>
        </InfoHint>
    );
}
