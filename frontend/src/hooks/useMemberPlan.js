import { useQuery } from '@tanstack/react-query';
import { queryErrorStatus } from './liveUpdateQueries';
import memberService from '../services/memberService';
import useAuthStore from '../store/useAuthStore';
import { memberKeys } from './queryKeys';

export default function useMemberPlan(enabled = true) {
    const memberId = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    return useQuery({
        queryKey: memberKeys.plan(memberId, revision),
        queryFn: async ({ signal }) => {
            let plan;
            try {
                plan = await memberService.getPlan(signal);
            } catch (error) {
                if ([401, 403, 404].includes(queryErrorStatus(error))) return null;
                throw error;
            }
            if (typeof plan?.storeLimit !== 'number' && !(plan?.business && plan.unlimitedStoreRegistration)) {
                throw new Error('요금제를 불러오지 못했어요.');
            }
            return plan;
        },
        enabled: enabled && memberId != null,
        retry: false,
    });
}
