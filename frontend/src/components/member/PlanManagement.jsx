import { useState } from 'react';
import PropTypes from 'prop-types';
import { Switch, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { Bone, RefreshButton, SegmentedControl } from '../common';
import PlanDialog, { PlanViewButton } from './PlanDialog';
import styles from './myPageStyles';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { memberKeys } from '../../hooks/queryKeys';
import { invalidatePublicBadgeData } from '../../hooks/invalidateAfterWrite';
import { currentSession, isCurrentSession } from '../../api/sessionScope';

const { Text } = Typography;
const expiryDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' });
const badgeOptions = [{ value: 'VERIFIED_BUSINESS', label: '인증 사업자' }, { value: 'PRO', label: '프로' }];

export default function PlanManagement({ query }) {
    const { data: plan, isPending, isFetching, isError, refetch } = query;
    const [pending, setPending] = useState(null);
    const [failure, setFailure] = useState(null);
    const [dialogOpen, setDialogOpen] = useState(false);
    const client = useQueryClient();
    const user = useAuthStore(state => state.user);
    const admin = user?.role === 'ADMIN';
    const update = async (action, request) => {
        const { sessionRevision } = useAuthStore.getState();
        if (pending || user?.id == null) return;
        const { epoch } = currentSession();
        const queryKey = memberKeys.plan(user.id, sessionRevision);
        setPending(action);
        setFailure(null);
        try {
            const next = await request(user.id);
            if (!isCurrentSession(epoch)) return;
            await client.cancelQueries({ queryKey });
            if (!isCurrentSession(epoch)) return;
            client.setQueryData(queryKey, next);
            void invalidatePublicBadgeData(client);
        } catch {
            if (isCurrentSession(epoch)) {
                setFailure(action);
                void refetch();
            }
        } finally {
            if (isCurrentSession(epoch)) setPending(null);
        }
    };

    return <section id="plan" className="reserve-plan-management" aria-label="요금제 관리" style={styles.notificationSection}>
        <div style={{ ...styles.notifRow, padding: 0, marginBottom: 12 }}>
            <Text strong style={{ ...styles.sectionTitle, marginBottom: 0 }}>요금제 관리</Text>
            <RefreshButton label="요금제 새로고침" onReload={refetch} loading={isFetching} />
        </div>
        {isPending && <Bone height={44} width="100%" pageLoading={false} />}
        {!isPending && !plan && <p role="status" className="reserve-plan-description">
            {isError ? '요금제를 불러오지 못했어요.' : '현재 요금제 관리를 이용할 수 없어요.'}
        </p>}
        {plan && <>
            <div style={styles.notifRow}>
                <div>
                    <strong>{plan.pro ? '프로' : '무료'}</strong>
                    {plan.business && <p className="reserve-plan-description">가게 {plan.registeredStores}곳 등록 · {plan.unlimitedStoreRegistration ? '등록 한도 없음' : `한도 ${plan.storeLimit}곳`}</p>}
                    {plan.proUntil && <p className="reserve-plan-description">{plan.pro ? '이용 종료일' : '이용 종료'} {expiryDate.format(new Date(plan.proUntil))}</p>}
                </div>
                <PlanViewButton open={dialogOpen} onClick={() => setDialogOpen(true)} />
            </div>
            {(plan.business || plan.pro || admin) && <div style={styles.notifRow}>
                <div><strong>배지 공개</strong><p className="reserve-plan-description">{plan.business ? '내 계정과 등록한 가게에 배지를 표시해요.' : '내 계정에 배지를 표시해요.'}</p></div>
                <Switch className="reserve-preference-switch" size="small" aria-label="배지 공개" checked={plan.publicBadgesVisible}
                    loading={pending === 'visibility'} disabled={Boolean(pending)}
                    onChange={visible => void update('visibility', id => memberService.setBadgeVisibility(id, visible))} />
            </div>}
            {failure === 'visibility' && <p role="alert" className="reserve-field-error">배지 공개 설정을 저장하지 못했어요.</p>}
            {plan.publicBadgePreference && <div className="reserve-plan-badge-preference" aria-busy={pending === 'badge'}>
                <SegmentedControl aria-label="대표 배지" options={badgeOptions} value={plan.publicBadgePreference} disabled={Boolean(pending)}
                    onChange={value => { if (value !== plan.publicBadgePreference) void update('badge', id => memberService.setBadgePreference(id, value)); }} />
            </div>}
            {failure === 'badge' && <p role="alert" className="reserve-field-error">대표 배지를 저장하지 못했어요.</p>}
            <PlanDialog open={dialogOpen} onClose={() => setDialogOpen(false)} plan={plan} />
        </>}
    </section>;
}

PlanManagement.propTypes = { query: PropTypes.object.isRequired };
