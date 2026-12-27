import { useLayoutEffect, useRef, useState } from 'react';
import { Spin } from 'antd';
import Button from '../common/Button';
import DataState from '../common/DataState';
import ListPhoto from '../common/ListPhoto';
import ResponsiveModal from '../common/ResponsiveModal';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import { CloseOutlined, DownloadOutlined, FileTextOutlined, PaperClipOutlined, PictureOutlined } from '../common/icons';
import useImagePreview from '../../hooks/useImagePreview';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { loadMailFile, loadMailImage } from '../../services/mailAttachmentService';
import { formatChatFileSize } from '../../utils/chatAttachments';
import downloadBlob from '../../utils/downloadBlob';
import type { MailFile } from '../../utils/mailAttachments';
import MailDocumentPreview from './MailDocumentPreview';

type AttachmentsProps = {
    files: readonly MailFile[];
    scope?: string;
    error?: unknown;
    loading?: boolean;
    retry?: () => void;
    retrying?: boolean;
    onRemove?: (file: MailFile) => void;
    disabled?: boolean;
    detail?: boolean;
};
type DocumentState = { scope: string; file: MailFile; open: boolean };
type TransferState = { scope: string } & ({ uid: string; error?: never } | { uid?: never; error: string });

export default function MailAttachments({
    files, scope = '', error, loading, retry, retrying, onRemove, disabled, detail = false,
}: AttachmentsProps) {
    const { handlePreview, previewNode } = useImagePreview();
    const [imageScope, setImageScope] = useState<string | null>(null);
    const [document, setDocument] = useState<DocumentState | null>(null);
    const [transferState, setTransferState] = useState<TransferState | null>(null);
    const request = useRef<AbortController | null>(null);
    useLayoutEffect(() => () => {
        request.current?.abort();
        request.current = null;
    }, [scope]);

    if (error) return <DataState compact state="error" subject="첨부 파일" error={error} onRetry={retry} retrying={retrying} />;
    if (loading) return <div role="status" aria-label="첨부 파일 불러오는 중"><Spin size="small" /></div>;
    if (!files.length) return null;

    const photoGallery = files.filter(file => file.kind === 'image' && file.url);
    const active = document?.scope === scope ? document : null;
    const status = transferState?.scope === scope ? transferState : null;
    const busy = status?.uid != null;
    const transfer = async (file: MailFile, previewImage = false) => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const session = currentSession();
        const signal = AbortSignal.any([controller.signal, session.signal]);
        const valid = () => !signal.aborted && isCurrentSession(session.epoch);
        setTransferState({ uid: file.uid, scope });
        try {
            if (previewImage) {
                const url = await loadMailImage(file, signal);
                if (valid()) {
                    setImageScope(scope);
                    handlePreview({ ...file, url }, undefined);
                }
            } else {
                const blob = await loadMailFile(file, signal);
                if (valid()) downloadBlob(file.filename, blob);
            }
            if (valid()) setTransferState(null);
        } catch {
            if (valid()) setTransferState({ scope, error: '파일을 불러오지 못했어요. 다시 시도해주세요.' });
        } finally {
            if (request.current === controller) request.current = null;
        }
    };
    const preview = (file: MailFile) => {
        if (file.kind !== 'image') setDocument({ file, open: true, scope });
        else if (file.url) {
            setImageScope(scope);
            handlePreview(file, photoGallery);
        } else void transfer(file, true);
    };
    const close = () => setDocument(previous => previous && { ...previous, open: false });

    return <section className={`reserve-mail-files${detail ? ' reserve-mail-files--detail' : ''}`} aria-label="첨부 파일">
        {!detail && !onRemove && <div className="reserve-mail-files__title">
            <PaperClipOutlined aria-hidden="true" /> 첨부 파일 {files.length}개
        </div>}
        <ul className="reserve-mail-files__list">
            {files.map(file => <li key={file.uid} className="reserve-mail-file">
                <button type="button" className="reserve-mail-file__preview" aria-busy={file.preparing || undefined}
                    aria-label={file.kind === 'image' ? '첨부 사진 크게 보기' : file.kind || detail ? `${file.filename} 미리보기` : file.filename}
                    aria-description={file.kind === 'image' ? file.filename : undefined}
                    title={detail && file.kind ? (file.kind === 'image' ? '첨부 사진 크게 보기' : '미리보기') : undefined}
                    disabled={disabled || !file.kind || file.preparing} onClick={() => preview(file)}>
                    {file.url ? <ListPhoto src={file.url} alt="" compact={Boolean(detail)} /> : file.preparing
                        ? <Spin size="small" /> : file.kind === 'image'
                            ? <PictureOutlined aria-hidden="true" /> : <FileTextOutlined aria-hidden="true" />}
                    {!detail && <span className="reserve-mail-file__name">
                        <span title={file.filename} dir="auto">{file.filename}</span>
                        <small>{formatChatFileSize(file.size)}</small>
                    </span>}
                </button>
                {detail && <span className="reserve-mail-file__name">
                    <UnderlinedTextButton className="reserve-mail-file__download" title={file.filename} dir="auto"
                        aria-description="다운로드" disabled={busy || disabled} onClick={() => transfer(file)}>
                        {file.filename}
                    </UnderlinedTextButton>
                    <small>{formatChatFileSize(file.size)}</small>
                </span>}
                {onRemove ? <Button variant="ghost" icon={<CloseOutlined aria-hidden="true" />} disabled={disabled}
                    aria-label={`${file.filename} 삭제`} onClick={() => onRemove(file)} />
                    : <Button variant="ghost" icon={<DownloadOutlined aria-hidden="true" />} disabled={busy}
                        loading={busy && status.uid === file.uid} aria-label={`${file.filename} 다운로드`}
                        onClick={() => transfer(file)} />}
            </li>)}
        </ul>
        {status?.error && <span role="alert" className="reserve-field-error">{status.error}</span>}
        {imageScope === scope && previewNode}
        <ResponsiveModal open={Boolean(active?.open)} centered width={760} mobileSize="tall" destroyOnHidden
            title={<span className="reserve-mail-files__filename">{active?.file.filename}</span>} onCancel={close}
            afterClose={() => setDocument(previous => previous?.open ? previous : null)}
            footer={active && !active.file.originFileObj ? <>
                {status?.error && <span role="alert" className="reserve-field-error">{status.error}</span>}
                <Button size="sm" icon={<DownloadOutlined aria-hidden="true" />} loading={busy}
                    onClick={() => transfer(active.file)}>다운로드</Button>
            </> : null}>
            {active && <MailDocumentPreview file={active.file} />}
        </ResponsiveModal>
    </section>;
}
