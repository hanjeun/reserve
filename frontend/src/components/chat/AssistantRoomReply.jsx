import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FormField, FormModal, FormTextArea } from '../common';
import useAuthStore from '../../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';
import { httpStatusOf } from '../../utils/listErrorMessage';
import { selectionKeyOf } from './messengerContentModel';
import { deviceRoomReply, draftRoomReply, roomReplyContext, sameReplyContext } from './roomReply';

export default function AssistantRoomReply({ identity, threadKey, kind, title, thread, messages, load, send, onClose, reload }) {
    const [open, setOpen] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [stale, setStale] = useState(false);
    const [original] = useState(() => ({
        roomId: thread.roomId, viewer: thread.viewerRole, title,
        rows: roomReplyContext(messages, thread.viewerRole),
    }));
    const [draft, setDraft] = useState(() => draftRoomReply(original.rows, kind));
    const [preparing, setPreparing] = useState(() => Boolean(draft && globalThis.LanguageModel?.availability));
    const submitting = useRef(false);
    const active = useRef(false);
    const changed = stale || original.title !== title || thread.roomId !== original.roomId || thread.viewerRole !== original.viewer
        || thread.canSend !== true || !sameReplyContext(original.rows, roomReplyContext(messages, original.viewer));
    useLayoutEffect(() => {
        active.current = open && !changed;
        return () => { active.current = false; };
    }, [open, changed]);
    useEffect(() => {
        if (!preparing || !open || changed) return undefined;
        const controller = new AbortController();
        const timeout = setTimeout(() => {
            controller.abort();
            setPreparing(false);
        }, 4500);
        void deviceRoomReply(original.rows, kind, controller.signal).then(text => {
            if (controller.signal.aborted || !active.current) return;
            if (text) setDraft(text);
            setPreparing(false);
        });
        return () => { clearTimeout(timeout); controller.abort(); };
    }, [changed, kind, open, original, preparing]);
    const latest = original.rows[0];
    const available = latest && !latest.mine && Number.isSafeInteger(original.roomId) && original.roomId > 0 && original.viewer;
    const current = () => {
        const auth = useAuthStore.getState();
        const chat = useMessengerStore.getState();
        return active.current && auth.isLoggedIn && !auth.isLoggingOut && !auth.authRestoring && auth.user?.role === 'ADMIN'
            && messengerIdentityOf(auth) === identity && chat.sessionIdentity === identity && chat.activeThread
            && chat.view === 'conversations' && selectionKeyOf(chat.selection) === threadKey;
    };
    const confirm = async () => {
        const text = draft.trim();
        if (submitting.current || preparing || !available || !text || text.length > 2000 || !current()) return;
        submitting.current = true;
        setBusy(true);
        setError('');
        try {
            // 전송 직전 같은 대화의 권한·수신자·최근 문맥을 다시 확인해요.
            const fresh = await load();
            if (!current()) return;
            if (fresh?.roomId !== original.roomId || fresh?.viewerRole !== original.viewer || fresh.canSend !== true
                || fresh.title !== thread.title || fresh.counterpartPublicProfileId !== thread.counterpartPublicProfileId
                || !sameReplyContext(original.rows, roomReplyContext(fresh.messages ?? [], original.viewer))) {
                setStale(true);
                return;
            }
            const sent = await send(text, [], undefined, thread.messageRepliesEnabled ? latest.id : undefined);
            if (sent === 1) setOpen(false);
            else setError('전송 결과를 확인하지 못했어요. 대화에서 확인해 주세요.');
        } catch (failure) {
            if ([401, 403, 404, 410].includes(httpStatusOf(failure))) {
                setStale(true);
                setError('최신 대화를 확인하지 못했어요. 대화 권한을 다시 확인해 주세요.');
            } else setError('최신 대화를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    };
    const close = () => { if (!submitting.current) setOpen(false); };
    return <FormModal title="답장 확인" rootClassName="sentry-block" open={open} onClose={close}
        afterClose={() => { onClose(); if (stale) reload(); }} submitting={busy}
        submitText="확인 후 전송" onSubmit={confirm} submitDisabled={preparing || changed || !available || !draft.trim()}>
        <strong>받는 사람 · {title}</strong>
        {changed && !busy && open ? <p role="alert">{error || '대화가 바뀌었어요. 최신 내용을 확인하고 초안을 다시 만들어 주세요.'}</p>
            : !available ? <p role="status">최근에 받은 글이 있는 대화에서 답장을 만들 수 있어요.</p>
            : <>
                <div className="reserve-messenger-ai-context">
                    {original.rows.slice(0, 3).reverse().map(row => <p key={row.id}>
                        <strong>{row.mine ? '나' : title}</strong> {row.text}
                    </p>)}
                </div>
                {preparing ? <p role="status">이 기기에서 답장 초안을 작성하고 있어요.</p> : <FormField label="답장 초안">
                    <FormTextArea aria-label="답장 초안" value={draft} rows={3} maxLength={2000} disabled={busy}
                        placeholder="민감한 내용은 답장을 직접 작성해 주세요." onChange={event => setDraft(event.target.value)} />
                </FormField>}
                <small>이 대화의 최근 글만 기기에서 확인해요. 외부 AI에 보내지 않아요.</small>
            </>}
        {!changed && error && <p role="alert">{error}</p>}
    </FormModal>;
}

AssistantRoomReply.propTypes = {
    identity: PropTypes.string.isRequired, threadKey: PropTypes.string.isRequired, kind: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired, thread: PropTypes.object.isRequired, messages: PropTypes.array.isRequired,
    load: PropTypes.func.isRequired, send: PropTypes.func.isRequired, onClose: PropTypes.func.isRequired, reload: PropTypes.func.isRequired,
};
