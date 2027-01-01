import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import { memberScope } from '../api/sessionScope';
import { API_ENDPOINTS } from '../constants';
import type { Id, MemberBadges, MemberRole } from './index';
import type { PaymentReceipt } from './paymentService';

type Location = {
    latitude: number; longitude: number; address?: string | null; zipCode?: string | null; addressDetail?: string | null;
};
type MemberUpdate = { name?: string; emailNotificationEnabled?: boolean };
type Member = {
    id: number; name: string; email: string; role: MemberRole; profileImage?: string | null;
    emailNotificationEnabled: boolean; termsAgreed: boolean; marketingAgreed: boolean; status: string;
    marketingConsentOn?: string;
    suspendedUntil?: string | null; suspendReason?: string | null; latitude?: number | null; longitude?: number | null;
    locationAddress?: string | null; locationZipCode?: string | null; locationAddressDetail?: string | null;
};
type BadgePreference = 'VERIFIED_BUSINESS' | 'PRO' | 'BOTH' | 'ADMINISTRATOR';
type PaymentMethod = { brand: string; channelKey: string };
type TestCheckout = {
    policyVersion: string; amount: number; termsAccepted: boolean; renew: boolean; paymentMethod?: PaymentMethod | null;
};
type TestPayment = { merchantUid: string; brand: string; amount: number; approvedAt: string; periodEnd: string };
type Offer = {
    monthlyPriceDraftWon: number; testCheckoutAvailable: boolean; testPolicyVersion: string | null;
    gatewayTestCheckout: boolean; pendingTestPaymentId: string | null; gatewayTestResumeAmountWon: number | null;
    gatewayTestMethods: PaymentMethod[];
};
type TestBilling = {
    amount: number; renew: boolean; approvedAt: string; periodEnd: string; fullRefundUntil: string;
    fullRefundAvailable: boolean; refundState: string;
};
type Plan = {
    business: boolean; pro: boolean; proUntil: string | null; registeredStores: number; storeLimit: number | null;
    unlimitedStoreRegistration: boolean; canPreviewStoreFaq: boolean; freeStoreLimit: number; proStoreLimit: number;
    publicBadgesVisible: boolean; publicBadgePreference: BadgePreference; badges: MemberBadges; offer: Offer;
    testBilling: TestBilling | null; testPayment: TestPayment | null; testPayments: TestPayment[];
};
type TestPreparation = {
    merchantUid: string; storeId: string; amount: number; productName: string;
    testCardChannelKey: string | null; paymentMethod: PaymentMethod | null; dispatched: boolean;
};
type Device = {
    id: string; os: string; browser: string; expiresAt: string | null;
    current: boolean; sessionState: string; registered: boolean; signedInAt: string | null;
};
type LoginMethods = {
    memberId: number; passwordEnabled: boolean; socialProvider: string | null; email: string;
    socialProofFresh: boolean; linkableSocialProvider: string | null; browserTrust: string;
    deviceFactorAvailable: boolean; deviceSessionsAvailable: boolean;
};
type OAuthRequest = { provider: string; currentPassword?: string | null; reauthenticate?: boolean; rememberBrowser?: boolean };
type PasswordSetup = { challengeId: string; code: string; password: string; confirmation: string };
type PasswordChange = { currentPassword: string; newPassword: string; newPasswordConfirm: string };
type WithdrawalReadiness = {
    canWithdraw: boolean;
    openStores: number; unresolvedReservations: number; unresolvedRefunds: number;
    openPaymentIssues: number; unfinishedWebhooks: number; recoveryEnabled: boolean;
};

const loginMethodMutationScope = (memberId: Id) => ({ ...memberScope(memberId), skipAuthRefresh: true });

const memberService = {
    /** 내 정보 조회 */
    getMe: () => api.get<Member>(API_ENDPOINTS.MEMBER.ME),
    getPlan: (signal?: AbortSignal) => api.get<Plan>('/api/member/plan', { signal }),
    setBadgeVisibility: (memberId: Id, visible: boolean) => api.patch<Plan>('/api/member/plan/badge-visibility', { visible }, loginMethodMutationScope(memberId)),
    setBadgePreference: (memberId: Id, preference: BadgePreference) => api.patch<Plan>('/api/member/plan/badge-preference', { preference }, loginMethodMutationScope(memberId)),
    completeTestPlanCheckout: (memberId: Id, checkout: TestCheckout) => api.post<Plan>('/api/member/plan/test-checkout', checkout, loginMethodMutationScope(memberId)),
    prepareTestPlanPayment: (memberId: Id, checkout: TestCheckout) => api.post<TestPreparation>('/api/member/plan/test-payment/prepare', checkout, loginMethodMutationScope(memberId)),
    dispatchTestPlanPayment: (memberId: Id, merchantUid: string, reopen?: boolean) => api.post<Plan | null>('/api/member/plan/test-payment/dispatch', { merchantUid, reopen }, loginMethodMutationScope(memberId)),
    verifyTestPlanPayment: (memberId: Id, merchantUid: string) => api.post<Plan>('/api/member/plan/test-payment/verify', { merchantUid }, loginMethodMutationScope(memberId)),
    getTestPlanReceipt: (merchantUid: string, signal?: AbortSignal) => api.get<PaymentReceipt>('/api/member/plan/test-payment/receipt', { params: { merchantUid }, signal }),
    endTestPlanRenewal: (memberId: Id, periodEnd: string) => api.post<Plan>('/api/member/plan/test-billing/end-renewal', { periodEnd }, loginMethodMutationScope(memberId)),
    requestTestPlanRefund: (memberId: Id, periodEnd: string) => api.post<Plan>('/api/member/plan/test-billing/refund', { periodEnd }, loginMethodMutationScope(memberId)),

    getRegisteredDevices: (memberId: Id) => api.get<Device[]>('/api/member/login-methods/devices', loginMethodMutationScope(memberId)),
    registerCurrentDevice: (memberId: Id) => api.post<void>('/api/member/login-methods/devices', undefined, loginMethodMutationScope(memberId)),
    forgetRegisteredDevice: (memberId: Id, deviceId: string) => api.delete<void>(`/api/member/login-methods/devices/${deviceId}`, loginMethodMutationScope(memberId)),
    signOutRegisteredDevice: (memberId: Id, deviceId: string) => api.post<void>(`/api/member/login-methods/devices/${deviceId}/sign-out`, undefined, loginMethodMutationScope(memberId)),
    getLoginMethods: (signal?: AbortSignal) => api.get<LoginMethods>('/api/member/login-methods', { signal }),
    beginLoginMethodOAuth: (memberId: Id, data: OAuthRequest) => api.post<{ authorizationUrl: string }>('/api/member/login-methods/oauth', data, memberScope(memberId)),
    sendLoginMethodCode: (memberId: Id, email: string) => api.post<{ challengeId: string, expiresAt: string }>('/api/member/login-methods/password/code', { email }, memberScope(memberId)),
    setLoginMethodPassword: (memberId: Id, data: PasswordSetup) => api.post<void>('/api/member/login-methods/password', data, loginMethodMutationScope(memberId)),
    removeLoginMethodPassword: (memberId: Id) => api.delete<void>('/api/member/login-methods/password', loginMethodMutationScope(memberId)),
    unlinkSocialLogin: (memberId: Id, currentPassword: string) => api.delete<void>('/api/member/login-methods/social', {
        ...loginMethodMutationScope(memberId), data: { currentPassword },
    }),

    /** 일반 회원 정보 수정 (비밀번호는 전용 관문 사용) */
    updateMember: (memberId: Id, data: MemberUpdate) => api.put<Member>(API_ENDPOINTS.MEMBER.UPDATE, data, memberScope(memberId)),

    /** 현재 비밀번호 재인증 후 변경. 성공하면 authVersion 회전 + refresh token 폐기로 모든 세션을 끊는다. */
    changePassword: (data: PasswordChange, memberId?: Id | null) => memberId == null ? api.put<void>(API_ENDPOINTS.MEMBER.PASSWORD, data)
        : api.put<void>('/api/member/login-methods/password', data, loginMethodMutationScope(memberId)),

    /** 프로필 이미지 업로드 */
    uploadProfileImage: async (memberId: Id, file: Blob) => {
        const formData = new FormData();
        formData.append('image', file);
        return api.post<Member>(API_ENDPOINTS.MEMBER.PROFILE_IMAGE, await publicPhotoForm(formData), memberScope(memberId));
    },

    /** 프로필 이미지 삭제 (기본 이미지로 초기화) */
    deleteProfileImage: (memberId: Id) => api.delete<Member>(API_ENDPOINTS.MEMBER.PROFILE_IMAGE, memberScope(memberId)),

    /** 회원 탈퇴 */
    deleteMember: (memberId?: Id | null, signal?: AbortSignal) => api.delete<void>(API_ENDPOINTS.MEMBER.DELETE, memberId == null ? undefined
        : { ...loginMethodMutationScope(memberId), signal }),

    /** 탈퇴 전 운영·결제 미결 상태 확인 */
    getWithdrawalReadiness: () => api.get<WithdrawalReadiness>(API_ENDPOINTS.MEMBER.WITHDRAWAL_READINESS),

    /** 마케팅 수신 동의 토글 (선택 동의 — 가입 후 언제든 변경) */
    updateMarketingConsent: (memberId: Id, marketingAgreed: boolean) =>
        api.patch<Member>(API_ENDPOINTS.MEMBER.MARKETING_CONSENT, { marketingAgreed }, memberScope(memberId)),

    /* 저장 위치는 거리순 정렬과 현재 위치 요청의 대안으로 사용한다. */
    // 주소 전체를 보내는 경우에만 빈 상세주소까지 반영해요.
    updateLocation: (memberId: Id, { latitude, longitude, address, zipCode, addressDetail }: Location) =>
        api.patch<Member>(API_ENDPOINTS.MEMBER.LOCATION, {
            latitude, longitude, address, zipCode, addressDetail,
            ...(address?.trim() && zipCode != null && addressDetail != null ? { replaceAddress: true } : {}),
        }, memberScope(memberId)),
};

export default memberService;
