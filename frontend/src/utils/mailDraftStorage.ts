import { deleteDraftRecord, LOCAL_DRAFT_TTL_MS, runDraftTransaction } from './localDraftDatabase';

type Owner = number | string;
export type MailDraftForm = { toEmail: string; subject: string; body: string; marketing: boolean };
type DraftInput = { id?: string; form: Omit<MailDraftForm, 'marketing'> & { marketing: boolean | null }; photos: File[] };
export type MailDraft = Required<DraftInput> & { key: string; savedAt: number; expiresAt: number };
type StoredMailDraft = MailDraft & { purposeSelected?: boolean };
type DraftSummary = Pick<MailDraft, 'id' | 'savedAt'> & Pick<MailDraftForm, 'toEmail' | 'subject'> & { bodyPreview: string };

const OBJECT_STORE = 'mail-forms';
const mailPrefix = (userId: Owner) => `member:${userId}:mail:`;
const mailKey = (userId: Owner, id: string) => `${mailPrefix(userId)}${id}`;
const run = (mode: 'readonly' | 'readwrite', operation: (store: IDBObjectStore) => void) =>
    runDraftTransaction(OBJECT_STORE, mode, operation);

export async function saveMailDraft(userId: Owner | null, { id = crypto.randomUUID(), form, photos }: DraftInput) {
    if (userId == null) throw new Error('관리자 계정을 확인할 수 없어 임시저장하지 못했어요.');
    const savedAt = Date.now();
    const { toEmail, subject, body, marketing } = form;
    const record: StoredMailDraft = { id, key: mailKey(userId, id), form: { toEmail, subject, body, marketing }, photos,
        purposeSelected: typeof marketing === 'boolean', savedAt, expiresAt: savedAt + LOCAL_DRAFT_TTL_MS };
    await run('readwrite', store => store.put(record));
}

export async function listMailDrafts(userId: Owner | null): Promise<DraftSummary[]> {
    if (userId == null || typeof indexedDB === 'undefined') return [];
    const prefix = mailPrefix(userId);
    const now = Date.now();
    const rows: DraftSummary[] = [];
    await run('readwrite', store => {
        const cursor = store.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            const { id, savedAt, expiresAt, form }: MailDraft = entry.value;
            if (expiresAt <= now) entry.delete();
            else rows.push({ id, savedAt, toEmail: form.toEmail, subject: form.subject, bodyPreview: form.body.slice(0, 120) });
            entry.continue();
        };
    });
    return rows.sort((left, right) => right.savedAt - left.savedAt);
}

export async function readMailDraft(userId: Owner | null, id: string): Promise<MailDraft | null> {
    if (userId == null || !id) return null;
    let draft: MailDraft | null = null;
    await run('readonly', store => {
        const request: IDBRequest<StoredMailDraft | undefined> = store.get(mailKey(userId, id));
        request.onsuccess = () => {
            const record = request.result;
            if (!record || !(record.expiresAt > Date.now())) return;
            // 이전 초안의 false는 미선택 기본값과 구분할 수 없어요. 직접 체크한 광고 분류만 이어받아요.
            const { form, purposeSelected, ...metadata } = record;
            const confirmed = form.marketing === true || (form.marketing === false && purposeSelected === true);
            draft = { ...metadata, form: { ...form, marketing: confirmed ? form.marketing : null } };
        };
    });
    return draft;
}

export async function deleteMailDraft(userId: Owner | null, id: string, expectedSavedAt?: number) {
    if (userId == null || !id) return;
    return deleteDraftRecord(OBJECT_STORE, mailKey(userId, id), expectedSavedAt);
}
