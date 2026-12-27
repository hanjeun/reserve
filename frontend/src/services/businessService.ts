import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';

type RegistrySearch = { name: string; province?: string; includePlaces?: boolean };
type Candidate = { businessName: string; businessNumber: string | null; region: string | null };
type RegistryCheck = { businessNumber: string; businessName: string; openingDate: string; representativeName: string };
type Check = 'MATCHED' | 'NOT_MATCHED' | 'NOT_FOUND' | 'SUSPENDED' | 'CLOSED';
type Application = { licenseImage: Blob; businessName: string; businessNumber?: string; memo?: string };
type Verification = {
    id: number; memberId: number; memberName: string; memberEmail: string;
    licenseImageKey?: string | null; licenseImageUrl?: string | null; businessName: string;
    businessNumber?: string | null; memo?: string | null; status: string; statusDisplayName: string;
    rejectionReason?: string | null; createdAt: string; processedAt?: string | null; processedByName?: string | null;
};

const businessService = {
    /** 내 인증 상태 조회 */
    getMyStatus: () => api.get<Verification | null>(API_ENDPOINTS.BUSINESS.MY_STATUS),
    registryCapabilities: (signal?: AbortSignal) => api.get<{ search: boolean, check: boolean }>(API_ENDPOINTS.BUSINESS.REGISTRY, { signal }),
    searchRegistry: (request: RegistrySearch, signal?: AbortSignal) => api.post<Candidate[]>(API_ENDPOINTS.BUSINESS.REGISTRY_SEARCH, request, { signal }),
    checkRegistry: (request: RegistryCheck, signal?: AbortSignal) => api.post<Check>(API_ENDPOINTS.BUSINESS.REGISTRY_CHECK, request, { signal }),

    /** 사업자 인증 신청 */
    submit: ({ licenseImage, businessName, businessNumber, memo }: Application) => {
        const formData = new FormData();
        formData.append('licenseImage', licenseImage);
        formData.append('businessName', businessName);
        if (businessNumber) formData.append('businessNumber', businessNumber);
        if (memo) formData.append('memo', memo);
        return api.post<Verification>(API_ENDPOINTS.BUSINESS.SUBMIT, formData);
    },

    /** 신청 취소 (PENDING 상태일 때) */
    cancel: () => api.delete<void>(API_ENDPOINTS.BUSINESS.CANCEL),

    /** 신청 수정 (PENDING 상태일 때) */
    update: ({ licenseImage, businessName, businessNumber, memo }: Partial<Application>) => {
        const formData = new FormData();
        if (businessName) formData.append('businessName', businessName);
        if (businessNumber) formData.append('businessNumber', businessNumber);
        if (memo !== undefined) formData.append('memo', memo);
        if (licenseImage) formData.append('licenseImage', licenseImage);
        return api.patch<Verification>(API_ENDPOINTS.BUSINESS.UPDATE, formData);
    },

    /** 사업자 자격 포기 (BUSINESS 상태일 때) */
    resign: () => api.post<void>(API_ENDPOINTS.BUSINESS.RESIGN),
};

export default businessService;
