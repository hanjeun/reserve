import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Spin, Typography, Upload, type UploadProps } from 'antd';
import FormModal, { FormField } from './FormModal';
import Button from './Button';
import ImageUploadButton from './ImageUploadButton';
import SortableImageUpload from './SortableImageUpload';
import MailPhotoStrip from './MailPhotoStrip';
import MailHtmlPreview from './MailHtmlPreview';
import MailAttachments from '../admin/MailAttachments';
import useImagePreview from '../../hooks/useImagePreview';
import { MAIL_FILE_ACCEPT, MAX_MAIL_FILES, mailDraftFile, mailUploadError, type MailFile } from '../../utils/mailAttachments';

type DraftProps = {
    title: string;
    open: boolean;
    onClose: () => void;
    validate: () => boolean;
    onSend: (files: File[]) => void;
    sending?: boolean;
    sendText?: string;
    navigationDirty?: boolean;
    draftChanged?: boolean;
    previewFields: readonly { label: string; value: ReactNode }[];
    loadPreview: (signal: AbortSignal) => Promise<string>;
    children?: ReactNode;
    initialPhotos?: readonly File[];
    onSaveDraft?: (files: File[]) => Promise<void>;
    onDraftSaved?: () => void;
    allowDocuments?: boolean;
};
type LocalFile = ReturnType<typeof mailDraftFile>;
type LocalPhoto = LocalFile & { kind: 'image'; name: string; status: 'done'; url: string; thumbUrl: string };
type DraftFile = LocalPhoto | (LocalFile & { kind: Exclude<LocalFile['kind'], 'image'> });

const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const EMPTY_PHOTOS: readonly File[] = [];
const { Paragraph } = Typography;

function localItem(file: File, uid: string, urls: Set<string>, allowDocuments: boolean): DraftFile {
    const item = mailDraftFile(file, uid);
    if (allowDocuments && item.kind !== 'image') return { ...item, kind: item.kind };
    const url = URL.createObjectURL(file);
    urls.add(url);
    return { ...item, kind: 'image', name: file.name, status: 'done', url, thumbUrl: url };
}

function previewFailure(error: unknown) {
    const response = error && typeof error === 'object' && 'response' in error && error.response;
    const data = response && typeof response === 'object' && 'data' in response && response.data;
    const message = data && typeof data === 'object' && 'message' in data && data.message;
    return typeof message === 'string' && message ? message : '메일 미리보기를 불러오지 못했어요. 다시 시도해주세요.';
}

export default function MailDraftModal({
    title, open, onClose, validate, onSend, sending, sendText = '보내기', navigationDirty, draftChanged = navigationDirty,
    previewFields, loadPreview, children, initialPhotos = EMPTY_PHOTOS, onSaveDraft, onDraftSaved, allowDocuments = false,
}: DraftProps) {
    const [reviewing, setReviewing] = useState(false);
    const [files, setFiles] = useState<DraftFile[]>([]);
    const [fileError, setFileError] = useState('');
    const [html, setHtml] = useState('');
    const [previewError, setPreviewError] = useState('');
    const [preparing, setPreparing] = useState(false);
    const [draftSaving, setDraftSaving] = useState(false);
    const [draftError, setDraftError] = useState('');
    const savingDraft = useRef(false);
    const previewRequest = useRef<AbortController | null>(null);
    const urls = useRef(new Set<string>());
    const nextFileId = useRef(0);
    const { handlePreview, previewNode, suppressLinkNavigation } = useImagePreview();
    useEffect(() => {
        const activeUrls = urls.current;
        return () => { for (const url of activeUrls) URL.revokeObjectURL(url); };
    }, []);
    useEffect(() => {
        if (!open) previewRequest.current?.abort();
        return () => previewRequest.current?.abort();
    }, [open]);
    useEffect(() => {
        if (!open || !initialPhotos.length) return;
        // IndexedDB에서 읽은 파일을 현재 작성기의 미리보기 URL로 복원한다.
        setFiles(initialPhotos.map((file, index) => localItem(file, `draft-${index}`, urls.current, allowDocuments)));
    }, [open, initialPhotos, allowDocuments]);

    const limit = allowDocuments ? MAX_MAIL_FILES : MAX_PHOTOS;
    const photos = files.filter(file => file.kind === 'image');
    const documents = files.filter(file => file.kind !== 'image');
    const attachmentsChanged = files.length !== initialPhotos.length
        || files.some((file, index) => file.originFileObj !== initialPhotos[index]);

    const afterClose = () => {
        for (const url of urls.current) URL.revokeObjectURL(url);
        urls.current.clear();
        setFiles([]);
        setFileError('');
        setReviewing(false);
        setHtml('');
        setPreviewError('');
        setPreparing(false);
        setDraftError('');
    };

    const edit = () => {
        previewRequest.current?.abort();
        setReviewing(false);
        setHtml('');
        setPreviewError('');
        setPreparing(false);
    };

    const selectFiles: NonNullable<UploadProps['beforeUpload']> = (file, batch) => {
        if (sending || batch[0] !== file) return Upload.LIST_IGNORE;
        let issue = '';
        if (allowDocuments) issue = mailUploadError([...files.map(item => item.originFileObj), ...batch]);
        else if (photos.length + batch.length > MAX_PHOTOS) issue = '사진은 최대 3장까지 첨부할 수 있어요.';
        else if (batch.some(photo => !PHOTO_TYPES.includes(photo.type) || !photo.size)) issue = 'JPG, PNG, WebP 사진을 첨부해주세요.';
        else if (batch.some(photo => photo.size > MAX_PHOTO_BYTES)) issue = '사진은 한 장당 2MB 이하로 첨부해주세요.';
        setFileError(issue);
        if (!issue) {
            const selected = batch.map(item => localItem(item, `local-${nextFileId.current++}`, urls.current, allowDocuments));
            setFiles(current => [...current, ...selected]);
        }
        return Upload.LIST_IGNORE;
    };

    const reorderPhotos = (ordered: LocalPhoto[]) => {
        let index = 0;
        setFiles(files.map(item => item.kind === 'image' ? ordered[index++] : item));
    };
    const removeFile = (file: Pick<MailFile, 'uid' | 'url'>) => {
        if (file.url && urls.current.delete(file.url)) URL.revokeObjectURL(file.url);
        setFiles(current => current.filter(item => item.uid !== file.uid));
        setFileError('');
        return false;
    };

    const submit = async () => {
        if (sending || preparing || savingDraft.current) return;
        if (reviewing && html) {
            onSend(files.map(item => item.originFileObj));
            return;
        }
        if (!validate()) return;
        const controller = new AbortController();
        previewRequest.current?.abort();
        previewRequest.current = controller;
        setReviewing(true);
        setPreparing(true);
        setPreviewError('');
        try {
            const result = await loadPreview(controller.signal);
            if (!controller.signal.aborted) setHtml(result);
        } catch (error) {
            if (!controller.signal.aborted) setPreviewError(previewFailure(error));
        } finally {
            if (!controller.signal.aborted) setPreparing(false);
        }
    };

    const persistDraft = async () => {
        if (!onSaveDraft) return;
        if (savingDraft.current) throw new Error('메일을 임시저장 중이에요.');
        savingDraft.current = true;
        setDraftSaving(true);
        setDraftError('');
        try { await onSaveDraft(files.map(item => item.originFileObj)); }
        finally { savingDraft.current = false; setDraftSaving(false); }
    };
    const saveAndClose = async () => {
        try { await persistDraft(); }
        catch { setDraftError('임시저장하지 못했어요. 다시 시도해주세요.'); return; }
        onDraftSaved?.();
    };

    return <FormModal title={reviewing ? title + ' 미리보기' : title} open={open} onClose={onClose} rootClassName="reserve-feed-modal"
        afterClose={afterClose} onSubmit={submit} submitting={sending} submitDisabled={preparing}
        submitText={reviewing ? (previewError ? '다시 불러오기' : sendText) : '미리보기'} cancelText={reviewing ? '수정하기' : '취소'}
        onCancelAction={reviewing ? edit : undefined} scrollResetKey={reviewing ? 1 : 0}
        navigationDirty={navigationDirty || attachmentsChanged} onSaveDraft={onSaveDraft && persistDraft} draftSaving={draftSaving}
        extraAction={onSaveDraft && !reviewing && <Button variant="outline" size="sm" onClick={saveAndClose}
            disabled={!(draftChanged || attachmentsChanged) || sending || draftSaving} loading={draftSaving}>임시저장</Button>}>
        {reviewing ? <>
            {previewFields.map(({ label, value }) => <FormField key={label} label={label}>
                <Paragraph style={{ margin: 0, overflowWrap: 'anywhere' }}>{value}</Paragraph>
            </FormField>)}
            {preparing && <div role="status" aria-label="메일 미리보기 불러오는 중"><Spin /></div>}
            {previewError && <Paragraph type="danger" role="alert">{previewError}</Paragraph>}
            {html && <MailHtmlPreview html={html} />}
            {allowDocuments ? <MailAttachments files={files} /> : <MailPhotoStrip photos={photos} />}
        </> : <>
            {children}
            <FormField label={allowDocuments ? '첨부 파일 · 최대 6개, 합계 6MB' : '사진 · 최대 3장, 한 장당 2MB'} error={fileError}>
                <SortableImageUpload listType="picture-card" fileList={photos} maxCount={limit} multiple
                    showTrigger={files.length < limit} onReorder={reorderPhotos}
                    accept={allowDocuments ? MAIL_FILE_ACCEPT : PHOTO_TYPES.join(',')} beforeUpload={selectFiles} disabled={sending}
                    aria-label={allowDocuments ? '첨부 파일 선택' : '첨부 사진 선택'} onClickCapture={suppressLinkNavigation}
                    onPreview={file => handlePreview(file, photos)} onRemove={removeFile}
                    showUploadList={{ showPreviewIcon: true, showRemoveIcon: true, showDownloadIcon: false }}>
                    <ImageUploadButton />
                </SortableImageUpload>
                {allowDocuments && <MailAttachments files={documents} onRemove={removeFile} disabled={sending} />}
            </FormField>
            {previewNode}
            {draftError && <Paragraph type="danger" role="alert">{draftError}</Paragraph>}
        </>}
    </FormModal>;
}
