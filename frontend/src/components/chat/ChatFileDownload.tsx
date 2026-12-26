import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import useAuthStore from '../../store/useAuthStore';
import useMessage from '../../hooks/useMessage';
import { formatChatFileSize } from '../../utils/chatAttachments';
import { requestChatDocumentBlob } from '../../utils/chatImageRequests';
import { isChatDocumentPath, saveChatBlob } from '../../utils/chatImageTransfer';
import { DownloadOutlined, FileTextOutlined } from '../common/icons';
import { SpinIndicator } from '../common/Loading';

type DownloadProps = { url?: string; filename?: string; bytes?: number; roomId?: number };

export default function ChatFileDownload({ url, filename, bytes, roomId }: DownloadProps) {
    const { message } = useMessage();
    const revision = useAuthStore(state => state.sessionRevision);
    const activeRequest = useRef<AbortController | null>(null);
    const roomScope = `${revision}:${roomId ?? ''}`;
    const scope = `${roomScope}:${url}`;
    const [status, setStatus] = useState(() => ({ scope, busy: false }));
    if (status.scope !== scope) setStatus({ scope, busy: false });
    const busy = status.scope === scope && status.busy;
    useLayoutEffect(() => () => {
        activeRequest.current?.abort();
        activeRequest.current = null;
    }, [scope]);
    const name = filename || '첨부 파일';
    const size = formatChatFileSize(bytes);
    const canDownload = isChatDocumentPath(url);
    const download = async () => {
        if (!canDownload || activeRequest.current) return;
        const request = new AbortController();
        activeRequest.current = request;
        setStatus({ scope, busy: true });
        const isCurrent = () => activeRequest.current === request && !request.signal.aborted
            && revision === useAuthStore.getState().sessionRevision;
        try {
            const blob = await requestChatDocumentBlob(url, request.signal, isCurrent, roomScope);
            if (!isCurrent()) return;
            saveChatBlob(blob, filename || 'reserve-chat-file');
        } catch (error) {
            if (isCurrent()) message.error((error as Error | null)?.message || '첨부 파일을 내려받지 못했어요.');
        } finally {
            if (activeRequest.current === request) {
                activeRequest.current = null;
                setStatus({ scope, busy: false });
            }
        }
    };
    return <button type="button" className={`reserve-chat-file-download${busy ? ' reserve-btn--center-loading' : ''}`} onClick={download}
        aria-label={canDownload ? `파일 내려받기: ${name}` : name} aria-busy={busy || undefined} disabled={busy || !canDownload}>
        <FileTextOutlined aria-hidden="true" />
        <span className="reserve-chat-draft-file-copy">
            <span title={name}>{name}</span>
            {size && <small>{size}</small>}
        </span>
        <DownloadOutlined aria-hidden="true" />
        {busy && <span className="reserve-btn__center-spinner" aria-hidden="true"><SpinIndicator /></span>}
    </button>;
}

ChatFileDownload.propTypes = { url: PropTypes.string, filename: PropTypes.string, bytes: PropTypes.number, roomId: PropTypes.number };
