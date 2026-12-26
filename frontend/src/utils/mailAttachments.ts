const FILE_TYPES = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    pdf: 'application/pdf',
    txt: 'text/plain',
    csv: 'text/csv',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
};

type Extension = keyof typeof FILE_TYPES;
export type MailArchiveKind = Extract<Extension, 'docx' | 'xlsx' | 'pptx' | 'zip'>;
export type MailFileKind = 'image' | 'text' | 'pdf' | MailArchiveKind;
export type MailFile = {
    uid: string;
    filename: string;
    size: number;
    kind: MailFileKind | null;
    contentType?: string;
    contentId?: string;
    original?: boolean;
    originFileObj?: File;
    url?: string;
    preparing?: boolean;
};

export const MAIL_FILE_ACCEPT = Object.keys(FILE_TYPES).map(ext => '.' + ext).join(',');
export const MAX_MAIL_FILES = 6;
export const MAX_MAIL_BYTES = 6 * 1024 * 1024;
const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
const hasType = (ext: string): ext is Extension => Object.hasOwn(FILE_TYPES, ext);
const fileType = (name: string) => {
    const ext = extension(name);
    return hasType(ext) ? FILE_TYPES[ext] : null;
};

function matchesType({ name, type }: Pick<File, 'name' | 'type'>) {
    const expected = fileType(name);
    if (!expected) return false;
    let mime = type?.split(';')[0].trim().toLowerCase();
    if (!mime || mime === 'application/octet-stream' || mime === expected) return true;
    if (mime === 'image/jpg') return expected === 'image/jpeg';
    if (extension(name) === 'csv') return mime === 'text/plain' || mime === 'application/vnd.ms-excel';
    if (mime === 'application/x-zip-compressed') mime = 'application/zip';
    return mime === 'application/zip' && ['docx', 'xlsx', 'pptx', 'zip'].includes(extension(name));
}

export function mailUploadError(files: readonly Pick<File, 'name' | 'type' | 'size'>[]) {
    if (files.length > MAX_MAIL_FILES) return '파일은 최대 6개까지 첨부할 수 있어요.';
    if (files.some(file => !file.size)) return '비어 있는 파일은 첨부할 수 없어요.';
    if (files.some(file => !matchesType(file))) return 'JPG, PNG, WebP, PDF, TXT, CSV, DOCX, XLSX, PPTX, ZIP 파일을 첨부해주세요.';
    if (files.reduce((total, file) => total + file.size, 0) > MAX_MAIL_BYTES) return '첨부 파일의 합계는 6MB 이하여야 해요.';
    return '';
}

export function mailFileKind(filename: string, type = fileType(filename)): MailFileKind | null {
    if (type === 'image/jpeg' || type === 'image/png' || type === 'image/webp') return 'image';
    if (!type || type !== fileType(filename)) return null;
    if (type.startsWith('text/')) return 'text';
    const ext = extension(filename);
    return ext === 'pdf' || ext === 'docx' || ext === 'xlsx' || ext === 'pptx' || ext === 'zip' ? ext : null;
}

export function mailDraftFile(file: File, uid: string) {
    return { uid, filename: file.name, size: file.size, kind: mailFileKind(file.name), originFileObj: file };
}

// 파일명에 경로·방향 제어 문자가 섞여도 저장할 확장자가 바뀌지 않게 한다.
export function mailDownloadName(name: string, type?: string) {
    const cleaned = String(name || 'attachment').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_').trim();
    return type && type === fileType(cleaned) ? cleaned : cleaned + '.bin';
}
