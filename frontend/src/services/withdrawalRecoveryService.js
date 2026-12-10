import api from '../api/axios';
import memberService from './memberService';

const base = '/api/member/withdrawal-recovery';
const adminBase = '/api/admin/withdrawal-recovery';
const memberScope = (memberId, signal) => ({
    headers: { 'X-Reserve-Member-Id': String(memberId) }, signal, skipAuthRefresh: true,
});

export const WITHDRAWAL_RECOVERY_POLICY_KEY = ['withdrawal-recovery-policy'];
export const validWithdrawalCode = value => /^[A-Za-z0-9_-]{43}$/.test(value);
export const withdrawalLoginMethods = (memberId, revision) => ({
    queryKey: ['withdrawal-login-methods', memberId, revision],
    queryFn: ({ signal }) => memberService.getLoginMethods(signal),
    staleTime: 5_000, gcTime: 0, retry: false,
});

const service = {
    policy: signal => api.get('/api/auth/withdrawal-recovery-policy', { signal, skipAuthRefresh: true }),
    prepare: (memberId, signal) => api.post(base + '/prepare', undefined, memberScope(memberId, signal)),
    complete: (memberId, value, signal) => api.post(base + '/complete', { value }, memberScope(memberId, signal)),
    submit: (memberId, value, signal) => api.post(base + '/requests', { value }, memberScope(memberId, signal)),
    requests: (memberId, signal) => api.get(base + '/requests', memberScope(memberId, signal)),
    snapshot: (memberId, id, signal) => api.get(base + '/requests/' + id, memberScope(memberId, signal)),
    adminQueue: (memberId, status, page, signal) => api.get(adminBase, { ...memberScope(memberId, signal), params: { status, page } }),
    review: (memberId, id, decision, signal) => api.post(adminBase + '/' + id + '/decision', { decision }, memberScope(memberId, signal)),
};

export default service;
