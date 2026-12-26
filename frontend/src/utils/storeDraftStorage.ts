import dayjs from 'dayjs';
import { deleteDraftRecord, LOCAL_DRAFT_TTL_MS, runDraftTransaction } from './localDraftDatabase';
import { isLegacyStoreId } from './storePublicAddress';

type OwnerId = string | number;
type DraftAddress = {
    userId: OwnerId | null;
    mode: 'create' | 'edit';
    storeId?: number | string;
    recoveryDraftKey?: string;
    personal?: boolean;
};
type FormValues = Record<string, unknown>;
type DraftFile = {
    uid: string;
    name?: string;
    url?: string;
    existingUrl?: string;
    type?: string;
    originFileObj?: File;
};
type SavedImage =
    | { kind: 'existing'; uid: string; name?: string; existingUrl: string; url?: string }
    | { kind: 'local'; uid: string; name: string; type: string; lastModified: number; file: File; existingUrl?: never };
type DraftContent = { values: FormValues; mainImage?: DraftFile[]; detailImages?: DraftFile[] };
type DraftInput = DraftContent & { key: string | null; baseFingerprint?: string | null; keepExisting?: boolean };
export type StoreDraft = {
    key: string;
    schemaVersion: number;
    savedAt: number;
    expiresAt: number;
    baseFingerprint: string | null;
    values: FormValues;
    mainImage: SavedImage[];
    detailImages: SavedImage[];
};
type Summary = Pick<StoreDraft, 'key' | 'savedAt'> & { storeId: string | null; name: string };

const OBJECT_STORE = 'store-forms';
const DRAFT_SCHEMA_VERSION = 1;

const DATE_LIST_FIELDS = {
    closedDates: 'YYYY-MM-DD',
    operatingPeriod: 'YYYY-MM-DD',
    sessionTimes: 'HH:mm',
    times: 'HH:mm',
    breakTimes: 'HH:mm',
    bookingOpeningPeriod: 'YYYY-MM-DD',
};
const DATE_FIELDS = { bookingOpeningDate: 'YYYY-MM-DD', bookingOpeningTime: 'YYYY-MM-DDTHH:mm' };

const runTransaction = (mode: 'readonly' | 'readwrite', operation: (store: IDBObjectStore) => void) =>
    runDraftTransaction(OBJECT_STORE, mode, operation);

// 같은 회원의 사업자 초안과 무료 공간 초안은 역할이 바뀌어도 서로 덮어쓰지 않는다.
const storeDraftPrefix = (userId: OwnerId, personal = false) => `member:${String(userId)}:${personal ? 'space' : 'store'}:`;
const recoveredTarget = /^create:recovered-[a-f0-9-]{36}-\d+$/i;

export const makeStoreDraftKey = ({ userId, mode, storeId, recoveryDraftKey, personal = false }: DraftAddress) => {
    if (userId == null) return null;
    const prefix = storeDraftPrefix(userId, personal);
    if (mode === 'create' && typeof recoveryDraftKey === 'string' && recoveryDraftKey.startsWith(prefix)
        && recoveredTarget.test(recoveryDraftKey.slice(prefix.length))) return recoveryDraftKey;
    const target = mode === 'edit' ? String(storeId ?? '') : 'new';
    if (mode === 'edit' && !target) return null;
    return `${prefix}${mode}:${target}`;
};

export const serializeStoreFormValues = (values: FormValues = {}) => {
    const serialized = { ...values };
    // Upload fileList는 별도 이미지 레코드로 저장한다. 폼 값에 중복 보관하면 Blob과 AntD 내부
    // 속성이 함께 복제돼 용량이 커지고, 브라우저별 structured-clone 차이도 생긴다.
    delete serialized.mainImage;
    delete serialized.detailImages;
    for (const [name, format] of Object.entries(DATE_FIELDS)) {
        const date = values[name] as dayjs.Dayjs | undefined;
        if (date?.format) serialized[name] = date.format(format);
    }

    Object.entries(DATE_LIST_FIELDS).forEach(([fieldName, format]) => {
        if (!Object.hasOwn(values, fieldName)) return;
        const fieldValue = values[fieldName];
        if (fieldValue == null) {
            serialized[fieldName] = fieldValue;
            return;
        }
        const list = Array.isArray(fieldValue) ? fieldValue : [fieldValue];
        serialized[fieldName] = list.map(item => {
            if (item == null) return null;
            if (typeof item === 'string') return item;
            return item?.format?.(format) ?? null;
        });
    });

    return serialized;
};

export const hydrateStoreFormValues = (values: FormValues = {}) => {
    const hydrated = { ...values };
    for (const name of Object.keys(DATE_FIELDS)) {
        if (values[name]) hydrated[name] = dayjs(values[name] as dayjs.ConfigType);
    }
    Object.entries(DATE_LIST_FIELDS).forEach(([fieldName, format]) => {
        if (!Object.hasOwn(values, fieldName)) return;
        const fieldValue = values[fieldName];
        if (fieldValue == null) {
            hydrated[fieldName] = fieldValue;
            return;
        }
        hydrated[fieldName] = (Array.isArray(fieldValue) ? fieldValue : [fieldValue])
            .map(item => {
                if (!item) return null;
                // customParseFormat 플러그인을 쓰지 않으므로 "09:00"을 dayjs에 그대로 주면 Invalid Date다.
                // 날짜 부분은 제출 때 버려지고 HH:mm만 쓰므로 고정 기준일에 붙여 안전하게 복원한다.
                return format === 'HH:mm' ? dayjs(`2000-01-01T${item}:00`) : dayjs(item);
            });
    });
    return hydrated;
};

export const serializeDraftImages = (files: DraftFile[] = []) => files.map<SavedImage | null>(file => {
    if (file?.existingUrl) {
        return {
            kind: 'existing',
            uid: file.uid,
            name: file.name,
            existingUrl: file.existingUrl,
            url: file.url ?? file.existingUrl,
        };
    }

    const source = file?.originFileObj;
    if (!source) return null;
    return {
        kind: 'local',
        uid: file.uid,
        name: file.name ?? source.name,
        type: file.type ?? source.type,
        lastModified: source.lastModified,
        file: source,
    };
}).filter((record): record is SavedImage => record !== null);

export const hydrateDraftImages = (records: SavedImage[] = []) => {
    const objectUrls: string[] = [];
    const files = records.map(record => {
        if (record.kind === 'existing') {
            return {
                uid: record.uid,
                name: record.name,
                status: 'done' as const,
                url: record.url ?? record.existingUrl,
                existingUrl: record.existingUrl,
            };
        }

        if (record.kind !== 'local' || !record.file) return null;
        const previewUrl = URL.createObjectURL(record.file);
        objectUrls.push(previewUrl);
        return {
            uid: record.uid,
            name: record.name ?? record.file.name,
            type: record.type ?? record.file.type,
            status: 'done' as const,
            originFileObj: record.file,
            url: previewUrl,
            thumbUrl: previewUrl,
            draftObjectUrl: previewUrl,
        };
    }).filter(Boolean);

    return { files, objectUrls };
};

// UTF-16 코드 단위 기준 비교 — 기본 sort()와 같은 순서.
const compareCodeUnits = (a: string, b: string) => {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
};

const stableValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
        // 기존 UTF-16 정렬을 유지해야 저장된 초안의 fingerprint가 달라지지 않는다.
        const fields = value as FormValues;
        return Object.keys(fields).sort(compareCodeUnits).reduce<FormValues>((result, key) => {
            result[key] = stableValue(fields[key]);
            return result;
        }, {});
    }
    return value;
};

export const fingerprintStoreDraftBase = ({ values, mainImage = [], detailImages = [] }: DraftContent) => JSON.stringify(stableValue({
    values: serializeStoreFormValues(values),
    mainImage: serializeDraftImages(mainImage).map(item => item.existingUrl ?? item.name),
    detailImages: serializeDraftImages(detailImages).map(item => item.existingUrl ?? item.name),
}));

export const saveStoreDraft = async ({ key, values, mainImage, detailImages, baseFingerprint, keepExisting = false }: DraftInput) => {
    if (!key) throw new Error('로그인 정보를 확인할 수 없어 임시저장하지 못했어요.');
    const savedAt = Date.now();
    const record: StoreDraft = {
        key,
        schemaVersion: DRAFT_SCHEMA_VERSION,
        savedAt,
        expiresAt: savedAt + LOCAL_DRAFT_TTL_MS,
        baseFingerprint: baseFingerprint ?? null,
        values: serializeStoreFormValues(values),
        mainImage: serializeDraftImages(mainImage),
        detailImages: serializeDraftImages(detailImages),
    };
    let saved = record;
    await runTransaction('readwrite', store => {
        if (!keepExisting) {
            store.put(record);
            return;
        }
        const request: IDBRequest<StoreDraft | undefined> = store.get(key);
        request.onsuccess = () => {
            const existing = request.result;
            if (existing?.schemaVersion === DRAFT_SCHEMA_VERSION && existing.expiresAt > savedAt) saved = existing;
            else store.put(record);
        };
    });
    return saved;
};

export const saveRecoveredStoreDraft = (userId: OwnerId | null, requestId: string, index: number, values: FormValues) => {
    const target = `create:recovered-${requestId}-${index}`;
    if (userId == null || !recoveredTarget.test(target)) throw new Error('복구할 가게 설정을 확인해주세요.');
    return saveStoreDraft({ key: storeDraftPrefix(userId) + target, values, keepExisting: true });
};

export const purgeExpiredStoreDrafts = async (now = Date.now()) => {
    if (typeof indexedDB === 'undefined') return 0;
    let removed = 0;
    await runTransaction('readwrite', store => {
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            const record: StoreDraft = cursor.value;
            if (record?.schemaVersion !== DRAFT_SCHEMA_VERSION || record?.expiresAt <= now) {
                cursor.delete();
                removed += 1;
            }
            cursor.continue();
        };
    });
    return removed;
};

export const readStoreDraft = async (key: string | null): Promise<StoreDraft | null> => {
    if (!key) return null;
    let draft: StoreDraft | null = null;
    // 만료 확인과 삭제 사이에 다른 탭이 같은 키에 저장한 새 초안을 지우지 않게 해요.
    await runTransaction('readwrite', store => {
        const request: IDBRequest<StoreDraft | undefined> = store.get(key);
        request.onsuccess = () => {
            const record = request.result;
            if (!record) return;
            if (record.schemaVersion !== DRAFT_SCHEMA_VERSION || record.expiresAt <= Date.now()) store.delete(key);
            else draft = record;
        };
    });
    return draft;
};

export const listStoreDrafts = async (userId: OwnerId | null, personal = false): Promise<Summary[]> => {
    if (userId == null) return [];
    const prefix = storeDraftPrefix(userId, personal);
    const now = Date.now();
    const drafts: Summary[] = [];
    await runTransaction('readonly', store => {
        const request = store.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            const record: StoreDraft = cursor.value;
            const target = record.key.slice(prefix.length);
            const storeId = target.startsWith('edit:') ? target.slice('edit:'.length) : null;
            if ((target === 'create:new' || recoveredTarget.test(target) || isLegacyStoreId(storeId)) && record.schemaVersion === DRAFT_SCHEMA_VERSION
                && record.expiresAt > now && Number.isFinite(record.savedAt)) {
                const name = typeof record.values?.name === 'string' ? record.values.name.trim() : '';
                drafts.push({ key: record.key, storeId, name, savedAt: record.savedAt });
            }
            cursor.continue();
        };
    });
    return drafts.sort((left, right) => right.savedAt - left.savedAt);
};

export const deleteStoreDraft = async (key: string | null) => {
    if (!key || typeof indexedDB === 'undefined') return;
    return deleteDraftRecord(OBJECT_STORE, key);
};

export const deleteSavedStoreDraft = (userId: OwnerId | null, key: string, expectedSavedAt: number, personal = false) =>
    userId != null && key.startsWith(storeDraftPrefix(userId, personal))
        ? deleteDraftRecord(OBJECT_STORE, key, expectedSavedAt) : false;

export const STORE_DRAFT_TTL_DAYS = LOCAL_DRAFT_TTL_MS / (24 * 60 * 60 * 1000);
