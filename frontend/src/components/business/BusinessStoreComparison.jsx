import { useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { Bone, DataState } from '../common';
import PlanDialog, { PlanViewButton } from '../member/PlanDialog';
import StatisticsCsvAction from './StatisticsCsvAction';
import { storeKeys } from '../../hooks/queryKeys';
import storeService from '../../services/storeService';
import useAuthStore from '../../store/useAuthStore';
import { downloadCsv } from '../../utils/csv';

const columns = [
    { key: 'storeName', label: '가게' },
    { key: 'reservations', label: '예약' },
    { key: 'completed', label: '완료' },
];

export default function BusinessStoreComparison({ range, plan }) {
    const memberId = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    const [offer, setOffer] = useState(false);
    const comparison = useQuery({
        queryKey: storeKeys.comparison(memberId, revision, range),
        queryFn: ({ signal }) => storeService.getMyStoreComparison(range, signal),
        enabled: memberId != null && plan.pro === true,
        retry: false,
    });
    const rows = comparison.data ?? [];
    const download = () => {
        if (useAuthStore.getState().sessionRevision !== revision || !rows.length || comparison.isError) return;
        downloadCsv(`reserve-store-comparison-${range}.csv`, columns, rows);
    };

    return <section className="reserve-plan-comparison-panel" aria-label="여러 가게 비교">
        <div className="reserve-plan-comparison-actions">
            {plan.pro ? <StatisticsCsvAction onClick={download} disabled={!rows.length || comparison.isFetching || comparison.isError}
                aria-label="가게 비교 CSV 다운로드" />
                : <><span>프로 플랜에서 여러 가게의 예약을 비교할 수 있어요.</span><PlanViewButton open={offer} onClick={() => setOffer(true)} /></>}
        </div>
        {plan.pro && (comparison.isError ? <DataState state="error" compact subject="가게 비교 통계" error={comparison.error}
            onRetry={() => void comparison.refetch()} retrying={comparison.isFetching} />
            : comparison.isPending ? <Bone width="100%" height={80} pageLoading={false} />
            : !rows.length ? <DataState state="empty" compact kind="store" title="비교할 가게가 없어요." />
            : <table className="reserve-plan-statistics" aria-label="가게별 예약과 완료 건수">
                <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
                <tbody>{rows.map(row => <tr key={row.storePublicId}>
                    <th scope="row">{row.storeName}</th><td>{row.reservations.toLocaleString('ko-KR')}</td><td>{row.completed.toLocaleString('ko-KR')}</td>
                </tr>)}</tbody>
            </table>)}
        <PlanDialog open={offer && !plan.pro} onClose={() => setOffer(false)} plan={plan} />
    </section>;
}

BusinessStoreComparison.propTypes = { range: PropTypes.string.isRequired, plan: PropTypes.object.isRequired };
