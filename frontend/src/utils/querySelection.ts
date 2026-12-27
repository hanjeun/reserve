type QueryPage = string | null | undefined;

const EMPTY_ALL_FILTERS = new Set(['domain', 'type']);
const ALL_FILTERS = new Set([
    ...EMPTY_ALL_FILTERS,
    'region', 'status', 'store', 'waitingStatus', 'newsType', 'period',
    'reservationStatus', 'reservationStore', 'noShowMemberStore', 'advertisementStore', 'newsStore', 'newsState',
    'chatReportStatus', 'reportStatus', 'commentReportStatus', 'reportAuditAction', 'benefitState',
]);

const isAll = (value: unknown) => value === '' || typeof value === 'string' && value.toLowerCase() === 'all';

// 페이지는 1부터 시작하고 서버가 허용하는 정수 offset까지 조회해요.
export const lastQueryPage = (size: number) => Math.floor(2_147_483_647 / size) + 1;
export const isPositiveQueryNumber = (value: QueryPage, maximum = Number.MAX_SAFE_INTEGER) => /^[1-9]\d*$/.test(value!)
    && Number.isSafeInteger(Number(value)) && Number(value) <= maximum;
export const readQueryPage = (value: QueryPage, maximum?: number) => isPositiveQueryNumber(value, maximum) ? Number(value) : 1;

// URL의 전체 선택만 통일한다. 검색어와 실제 API enum 값은 변환하지 않는다.
export const writeQuerySelection = <T>(key: string, value: T) => (
    ALL_FILTERS.has(key) && isAll(value) ? 'all' : value
);

export const readQuerySelection = <T>(key: string, value: T) => {
    if (value == null || !ALL_FILTERS.has(key) || !isAll(value)) return value;
    if (key === 'region') return 'all';
    return EMPTY_ALL_FILTERS.has(key) ? '' : 'ALL';
};

export const normalizeQuerySelections = (params: URLSearchParams, keys: readonly string[] | ReadonlySet<string>) => {
    keys.forEach(key => {
        if (params.has(key)) params.set(key, writeQuerySelection(key, params.get(key)!));
    });
    return params;
};
