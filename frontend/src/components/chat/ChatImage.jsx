import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { readFreshThreadThumbnail, requestChatImageBlob } from '../../utils/chatImageRequests';
import { chatParticipantImageId } from '../../utils/chatImageCache';
import { isAnnouncementImagePath } from '../../utils/chatImageTransfer';
import useChatImageVisibility from '../../hooks/useChatImageVisibility';
import useImagePreview from '../../hooks/useImagePreview';
import useMessage from '../../hooks/useMessage';
import useTouchTapGuard from '../../hooks/useTouchTapGuard';
import useAuthStore from '../../store/useAuthStore';
import Bone from '../common/Bone';
import { SpinIndicator } from '../common/Loading';
import { PictureOutlined } from '../common/icons';

const RETRY_DELAYS_MS = [500, 1500];
const THUMBNAIL_DISPLAY_EDGE = 112;
const canRetry = error => {
    if (error?.isSessionExpired || error?.isStaleSession || error?.code === 'CHAT_IMAGE_INVALID'
        || error?.code === 'ERR_CANCELED' || error?.name === 'AbortError') return false;
    const status = error?.status ?? error?.response?.status;
    return status == null || status === 429 || status >= 500 && status < 600;
};

function ChatPhoto({ src, original, thumbnail, roomScope, revision, loaded, fromCache, onLoad, onError }) {
    const { previewOpen, handlePreview, handleCancel, previewNode } = useImagePreview();
    const { message } = useMessage();
    const active = useRef(null);
    const tap = useTouchTapGuard();
    const [status, setStatus] = useState('idle');
    useLayoutEffect(() => () => { active.current?.abort(); active.current = null; }, []);
    const open = async () => {
        if (!loaded || previewOpen || active.current) return;
        if (!original) { handlePreview({ url: src }); return; }
        const controller = new AbortController();
        active.current = controller;
        const isCurrent = () => active.current === controller && !controller.signal.aborted
            && useAuthStore.getState().sessionRevision === revision;
        setStatus('loading');
        try {
            const blob = await requestChatImageBlob(original, controller.signal, isCurrent, roomScope);
            if (isCurrent()) {
                handlePreview({ originFileObj: blob });
            }
        } catch (error) {
            const status = error?.status ?? error?.response?.status;
            if (thumbnail && isCurrent() && !error?.retryAfterSeconds && (status === 404 || canRetry(error))) {
                const smaller = await requestChatImageBlob(thumbnail, controller.signal, isCurrent, roomScope).catch(() => null);
                if (smaller && isCurrent()) {
                    handlePreview({ originFileObj: smaller });
                    message.info?.('원본을 불러오지 못해 작은 사진을 표시해요.');
                    return;
                }
            }
            if (isCurrent()) {
                message.error?.('원본 사진을 불러오지 못했어요.');
            }
        } finally {
            if (isCurrent()) setStatus('idle');
            if (active.current === controller) active.current = null;
        }
    };
    return <>
        <button {...tap} type="button" className="reserve-chat-photo reserve-photo-preview-trigger" disabled={!loaded}
            aria-hidden={!loaded} aria-label="사진 크게 보기" aria-haspopup="dialog" aria-expanded={previewOpen}
            aria-busy={status === 'loading'} aria-disabled={status === 'loading' || undefined} onClick={open}
            onKeyDown={event => {
                if (event.key !== 'Escape' || (!previewOpen && !active.current)) return;
                event.stopPropagation();
                if (previewOpen) handleCancel();
                else { active.current.abort(); active.current = null; setStatus('idle'); }
            }}>
            {src ? <img src={src} alt="대화에 첨부한 사진" className="reserve-chat-photo-image" draggable={false} loading={fromCache ? 'lazy' : undefined}
                onLoad={onLoad} onError={onError} /> : <PictureOutlined aria-hidden="true" />}
        </button>
        {status === 'loading' && <output className="reserve-chat-photo-progress" aria-label="원본 사진을 불러오는 중">
            <SpinIndicator />
        </output>}
        {previewNode}
    </>;
}

ChatPhoto.propTypes = { src: PropTypes.string, original: PropTypes.string, thumbnail: PropTypes.string, roomScope: PropTypes.string.isRequired,
    revision: PropTypes.number, loaded: PropTypes.bool.isRequired, fromCache: PropTypes.bool,
    onLoad: PropTypes.func.isRequired, onError: PropTypes.func.isRequired };

/** 비공개 사진은 권한 확인 후 표시하고 개별 Object URL은 화면 종료 때 해제한다. */
export default function ChatImage({ url, thumbnailUrl, roomId, width, height, compact = false, localFile, previewOnly = false, thumbnailReadStartedAt }) {
    const revision = useAuthStore(state => state.sessionRevision);
    const roomScope = `${revision}:${roomId ?? ''}`;
    const source = thumbnailUrl || url;
    const scope = `${roomScope}:${url}:${source}`;
    const [result, setResult] = useState(null);
    const [local, setLocal] = useState(() => ({ roomScope, file: localFile }));
    if (local.roomScope !== roomScope || (localFile && local.file !== localFile)) setLocal({ roomScope, file: localFile });
    const localPreview = local.roomScope === roomScope ? local : null;
    const previewFile = localPreview?.file;
    useEffect(() => {
        if (!previewFile) return undefined;
        const src = URL.createObjectURL(previewFile);
        let mounted = true;
        queueMicrotask(() => {
            if (mounted) setLocal(previous => previous.roomScope === roomScope && previous.file === previewFile
                ? { ...previous, src } : previous);
        });
        return () => { mounted = false; URL.revokeObjectURL(src); };
    }, [previewFile, roomScope]);
    const activeRef = useRef(null);
    const { frameRef, near, canLoad } = useChatImageVisibility(scope);
    useLayoutEffect(() => {
        const active = { failures: 0, retryAt: 0, finished: false, controller: null, objectUrl: null };
        activeRef.current = active;
        return () => {
            if (activeRef.current === active) activeRef.current = null;
            active.controller?.abort();
            if (active.objectUrl) URL.revokeObjectURL(active.objectUrl);
        };
    }, [scope]);
    useLayoutEffect(() => {
        const active = activeRef.current;
        if (!active || active.finished || active.controller) return;
        const cached = readFreshThreadThumbnail(thumbnailUrl, roomScope, thumbnailReadStartedAt);
        if (!cached) return;
        active.objectUrl = URL.createObjectURL(cached);
        active.finished = true;
        setResult({ scope, src: activeRef.current.objectUrl, fromCache: true });
    }, [scope, thumbnailUrl, roomScope, thumbnailReadStartedAt]);
    useEffect(() => {
        const active = activeRef.current;
        if (!source || !near || !active || active.finished) return undefined;
        let cancelled = false;
        let timer;
        const isCurrent = () => !cancelled && activeRef.current === active
            && useAuthStore.getState().sessionRevision === revision && canLoad();
        const attempt = () => {
            if (!isCurrent()) return;
            // 화면 밖으로 나갔다가 돌아와도 서버가 지정한 대기 시간을 지킨다.
            const remaining = active.retryAt - Date.now();
            if (remaining > 0) {
                timer = setTimeout(attempt, Math.min(remaining, 2_147_483_647));
                return;
            }
            const controller = new AbortController();
            active.controller = controller;
            requestChatImageBlob(source, controller.signal, isCurrent, roomScope).then(blob => {
                if (!isCurrent() || controller.signal.aborted) return;
                active.objectUrl = URL.createObjectURL(blob);
                active.finished = true;
                setResult({ scope, src: active.objectUrl });
            }).catch(error => {
                if (!isCurrent() || controller.signal.aborted) return;
                if (canRetry(error) && active.failures < RETRY_DELAYS_MS.length) {
                    const delay = Math.max(RETRY_DELAYS_MS[active.failures], (error?.retryAfterSeconds || 0) * 1000);
                    active.retryAt = Date.now() + delay;
                    active.failures += 1;
                    attempt();
                    return;
                }
                active.finished = true;
                const status = error?.status ?? error?.response?.status;
                const denied = error?.isSessionExpired || error?.isStaleSession || [401, 403, 410].includes(status);
                setResult({ scope, error: true, denied });
                setLocal(previous => previous.roomScope === roomScope && previous.file ? { roomScope } : previous);
            });
        };
        attempt();
        return () => {
            cancelled = true;
            clearTimeout(timer);
            active.controller?.abort();
        };
    }, [near, scope, source, revision, roomScope, canLoad]);
    const current = previewOnly ? localPreview : result?.scope === scope ? result : null;
    const pictureWidth = current?.width || localPreview?.width || width;
    const pictureHeight = current?.height || localPreview?.height || height;
    const ratio = pictureWidth > 0 && pictureHeight > 0 ? pictureWidth / pictureHeight : 1;
    const aspectRatio = pictureWidth > 0 && pictureHeight > 0 ? `${pictureWidth} / ${pictureHeight}` : '1';
    const frame = compact
        ? { width: THUMBNAIL_DISPLAY_EDGE * Math.min(1, ratio), height: THUMBNAIL_DISPLAY_EDGE * Math.min(1, 1 / ratio) }
        : { width: 240, aspectRatio };
    const loaded = current?.loaded === true;
    const fallback = Boolean(current?.error && !current.denied && thumbnailUrl);
    const settleLocal = (failed, node) => {
        const { naturalWidth: width, naturalHeight: height } = node || {};
        setLocal(previous => previous.src === localPreview?.src ? { ...previous, width, height, loaded: !failed, error: failed } : previous);
    };
    const settle = (failed, node) => {
        if (previewOnly) { settleLocal(failed, node); return; }
        setResult(previous => previous?.scope === scope && previous.src === current?.src
            ? { ...previous, loaded: !failed, error: failed, width: compact ? node?.naturalWidth : undefined,
                height: compact ? node?.naturalHeight : undefined } : previous);
        // 서버 사진이 표시되거나 최종 실패하면 임시 주소를 해제한다.
        if (previewFile) setLocal({ roomScope });
    };
    // <output> 은 암묵 role=status 이고 span 과 같은 인라인 요소다.
    return <div ref={frameRef} className={compact ? 'reserve-chat-photo-frame is-thumbnail' : 'reserve-chat-photo-frame'}
        style={{ ...frame, maxWidth: '100%' }}>
        {(!localPreview?.src || previewOnly) && (current?.error && !fallback ? <output>사진을 불러오지 못했어요.</output> : !loaded && !fallback && !current?.fromCache && <output className="reserve-chat-photo-loading" aria-label="사진을 불러오는 중" aria-busy="true">
            <Bone width="100%" height="100%" borderRadius={10} />
        </output>)}
        {!previewOnly && !loaded && localPreview?.src && <img src={localPreview.src} alt="전송한 사진 미리보기" draggable={false}
            className="reserve-chat-photo-image reserve-chat-photo-local" onLoad={event => settleLocal(false, event.currentTarget)} />}
        {(fallback || !current?.error && current?.src) && <ChatPhoto key={previewOnly ? current.src : scope} src={fallback ? undefined : current.src}
            original={chatParticipantImageId(url) || isAnnouncementImagePath(url) ? url : undefined} thumbnail={thumbnailUrl} roomScope={roomScope} revision={revision} loaded={loaded || fallback}
            fromCache={current?.fromCache}
            onLoad={event => settle(false, event.currentTarget)} onError={() => settle(true)} />}
    </div>;
}
ChatImage.propTypes = { url: PropTypes.string, thumbnailUrl: PropTypes.string, roomId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    width: PropTypes.number, height: PropTypes.number, compact: PropTypes.bool, localFile: PropTypes.object,
    previewOnly: PropTypes.bool, thumbnailReadStartedAt: PropTypes.number };
