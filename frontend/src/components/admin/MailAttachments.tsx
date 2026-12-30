import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Spin } from 'antd';
import Button from '../common/Button';
import DataState from '../common/DataState';
import ListPhoto from '../common/ListPhoto';
import ResponsiveModal from '../common/ResponsiveModal';
import Tooltip from '../common/Tooltip';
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
type DocumentState = { file: MailFile; open: boolean };
type TransferSource = 'image' | 'name' | 'download' | 'document';
type TransferState = { uid: string; source: TransferSource; error?: string };

export default function MailAttachments({
    files, scope = '', error, loading, retry, retrying, ...props
}: AttachmentsProps) {
    if (error) return <DataState compact state="error" subject="첨부 파일" error={error} onRetry={retry} retrying={retrying} />;
    if (loading) return <div role="status" aria-label="첨부 파일 불러오는 중"><Spin size="small" /></div>;
    if (!files.length) return null;

    // 같은 메일로 돌아와도 이전 세션의 요청·오류·미리보기를 재사용하지 않아요.
    return <AttachmentList key={scope} files={files} {...props} />;
}

function AttachmentList({ files, onRemove, disabled, detail = false }: AttachmentsProps) {
    const { handlePreview, previewNode } = useImagePreview();
    const [active, setDocument] = useState<DocumentState | null>(null);
    const [status, setTransferState] = useState<TransferState | null>(null);
    const errorId = useId();
    const request = useRef<AbortController | null>(null);
    useLayoutEffect(() => () => {
        const controller = request.current;
        request.current = null;
        controller?.abort();
    }, []);

    const photoGallery = files.filter(file => file.kind === 'image' && file.url);
    const busy = status != null && !status.error;
    const matches = (file: MailFile, source: TransferSource) => status?.uid === file.uid && status.source === source;
    const describedBy = (file: MailFile, source: TransferSource) => status?.error && matches(file, source) ? errorId : undefined;
    const failure = status?.error && <span id={errorId} role="alert" className="reserve-field-error">{status.error}</span>;
    const transfer = async (file: MailFile, source: TransferSource) => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const session = currentSession();
        const signal = AbortSignal.any([controller.signal, session.signal]);
        const valid = () => request.current === controller && !signal.aborted && isCurrentSession(session.epoch);
        const cancel = () => {
            if (request.current !== controller) return;
            request.current = null;
            setTransferState(null);
        };
        signal.addEventListener('abort', cancel, { once: true });
        setTransferState({ uid: file.uid, source });
        try {
            if (source === 'image') {
                const url = await loadMailImage(file, signal);
                if (valid()) handlePreview({ ...file, url }, undefined);
            } else {
                const blob = await loadMailFile(file, signal);
                if (valid()) downloadBlob(file.filename, blob);
            }
            if (valid()) setTransferState(null);
        } catch {
            if (valid()) setTransferState({ uid: file.uid, source, error: '파일을 불러오지 못했어요. 다시 시도해주세요.' });
        } finally {
            signal.removeEventListener('abort', cancel);
            if (request.current === controller) request.current = null;
        }
    };
    const preview = (file: MailFile) => {
        if (file.kind !== 'image') {
            if (status?.source === 'document' && status.error) setTransferState(null);
            setDocument({ file, open: true });
        } else if (file.url) handlePreview(file, photoGallery);
        else void transfer(file, 'image');
    };
    const close = () => setDocument(previous => previous && { ...previous, open: false });

    return <section className={`reserve-mail-files${detail ? ' reserve-mail-files--detail' : ''}`} aria-label="첨부 파일">
        {!detail && !onRemove && <div className="reserve-mail-files__title">
            <PaperClipOutlined aria-hidden="true" /> 첨부 파일 {files.length}개
        </div>}
        <ul className="reserve-mail-files__list">
            {files.map(file => {
                const imageLoading = file.preparing || (busy && matches(file, 'image'));
                const previewDisabled = disabled || !file.kind || file.preparing || (busy && file.kind === 'image' && !file.url);
                const nameLoading = busy && matches(file, 'name');
                return <li key={file.uid}>
                    <div className="reserve-mail-file">
                        <Tooltip title={file.kind === 'image' ? '첨부 사진 크게 보기' : '미리보기'} disabled={!detail || previewDisabled}>
                            <button type="button" className="reserve-mail-file__preview" aria-busy={imageLoading || undefined}
                                aria-describedby={describedBy(file, 'image')}
                                aria-label={file.kind === 'image' ? '첨부 사진 크게 보기' : file.kind || detail ? `${file.filename} 미리보기` : file.filename}
                                aria-description={file.kind === 'image' ? file.filename : undefined}
                                disabled={previewDisabled}
                                onClick={() => preview(file)}>
                                {file.url ? <ListPhoto src={file.url} alt="" compact={Boolean(detail)} /> : imageLoading
                                    ? <Spin size="small" /> : file.kind === 'image'
                                        ? <PictureOutlined aria-hidden="true" /> : <FileTextOutlined aria-hidden="true" />}
                                {!detail && <span className="reserve-mail-file__name">
                                    <span title={file.filename} dir="auto">{file.filename}</span>
                                    <small>{formatChatFileSize(file.size)}</small>
                                </span>}
                            </button>
                        </Tooltip>
                        {detail && <span className="reserve-mail-file__name">
                            <UnderlinedTextButton className="reserve-mail-file__download" title={file.filename} dir="auto"
                                aria-description="다운로드" aria-describedby={describedBy(file, 'name')}
                                aria-busy={nameLoading || undefined} disabled={busy || disabled} onClick={() => transfer(file, 'name')}>
                                {nameLoading && <span aria-hidden="true"><Spin size="small" /> </span>}
                                {file.filename}
                            </UnderlinedTextButton>
                            <small>{formatChatFileSize(file.size)}</small>
                        </span>}
                        {onRemove ? <Button variant="ghost" icon={<CloseOutlined aria-hidden="true" />} disabled={disabled}
                            aria-label={`${file.filename} 삭제`} onClick={() => onRemove(file)} />
                            : <Button variant="ghost" icon={<DownloadOutlined aria-hidden="true" />} disabled={busy || disabled}
                                loading={busy && matches(file, 'download')} aria-label={`${file.filename} 다운로드`}
                                aria-describedby={describedBy(file, 'download')} onClick={() => transfer(file, 'download')} />}
                    </div>
                    {status?.uid === file.uid && status.source !== 'document' && failure}
                </li>;
            })}
        </ul>
        {previewNode}
        <ResponsiveModal open={Boolean(active?.open)} centered width={760} mobileSize="tall" destroyOnHidden
            title={<span className="reserve-mail-files__filename">{active?.file.filename}</span>} onCancel={close}
            afterClose={() => setDocument(previous => previous?.open ? previous : null)}
            footer={active && !active.file.originFileObj ? <>
                {matches(active.file, 'document') && failure}
                <Button size="sm" icon={<DownloadOutlined aria-hidden="true" />}
                    disabled={disabled || (busy && !matches(active.file, 'document'))}
                    loading={busy && matches(active.file, 'document')} aria-describedby={describedBy(active.file, 'document')}
                    onClick={() => transfer(active.file, 'document')}>다운로드</Button>
            </> : null}>
            {active && <MailDocumentPreview file={active.file} />}
        </ResponsiveModal>
    </section>;
}
