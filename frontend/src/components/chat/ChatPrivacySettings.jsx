import { useEffect, useRef, useState } from 'react';
import { Modal } from 'antd';
import PropTypes from 'prop-types';
import useMessage from '../../hooks/useMessage';
import useAuthStore from '../../store/useAuthStore';
import { clearMemberChatAttachments, readChatAttachmentUsage } from '../../utils/chatAttachmentDiskCache';
import { formatChatFileSize } from '../../utils/chatAttachments';
import { clearChatImageCache } from '../../utils/chatImageCache';
import Button from '../common/Button';
import AnimatedContent from '../common/AnimatedContent';
import Disclosure from '../common/Disclosure';

const memberType = PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired;

function currentMember(memberId, revision, auth = useAuthStore.getState()) {
    return auth.isLoggedIn && !auth.authRestoring && !auth.isLoggingOut
        && auth.user?.id === memberId && auth.sessionRevision === revision;
}

function AttachmentCache({ memberId, revision }) {
    // 계정이 바뀌면 이전 세션의 확인창도 캐시 화면과 함께 사라져야 해요.
    const [confirmModal, holder] = Modal.useModal();
    const { confirm, message } = useMessage({ confirmModal });
    const dialog = useRef(null);
    const [usage, setUsage] = useState();
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        if (currentMember(memberId, revision)) {
            void readChatAttachmentUsage(memberId).then(result => {
                if (active && currentMember(memberId, revision)) setUsage(result);
            });
        }
        return () => {
            active = false;
            dialog.current = null;
        };
    }, [memberId, revision, attempt]);

    const clear = () => {
        if (dialog.current || !currentMember(memberId, revision)) return;
        dialog.current = confirm({
            title: '첨부파일 캐시를 비울까요?',
            content: '이 브라우저에 저장한 내 사진과 문서 사본만 지워요. 대화와 첨부파일 원본은 유지돼요.',
            okText: '비우기', okButtonProps: { danger: true }, focusable: { autoFocusButton: 'cancel' }, destroyOnHidden: true,
            onOk: async () => {
                if (!dialog.current || !currentMember(memberId, revision)) return;
                clearChatImageCache();
                await clearMemberChatAttachments(memberId);
                const remaining = await readChatAttachmentUsage(memberId);
                if (!dialog.current || !currentMember(memberId, revision)) return;
                setUsage(remaining);
                if (remaining?.count !== 0) message.error('캐시가 비워졌는지 확인하지 못했어요. 다시 시도해 주세요.');
            },
            afterClose: () => { dialog.current = null; },
        });
    };
    const summary = usage === undefined ? '저장 용량을 확인하고 있어요.'
        : usage === null ? '저장 용량을 확인하지 못했어요.'
            : `이 브라우저에 저장한 사진·문서 ${usage.count}개 · ${formatChatFileSize(usage.bytes)}`;
    return <>
        {holder}
        <AnimatedContent as="p" role="status" motionKey={summary}>{summary}</AnimatedContent>
        {usage === null && <Button variant="ghost-sm" size="sm"
            onClick={() => { setUsage(undefined); setAttempt(value => value + 1); }}>다시 확인</Button>}
        {usage && <Button variant="ghost-sm-danger" size="sm" disabled={!usage.count} onClick={clear}>캐시 비우기</Button>}
    </>;
}
AttachmentCache.propTypes = { memberId: memberType, revision: PropTypes.number };

export default function ChatPrivacySettings({ memberId, onViewHistory, onViewAiHistory, aiButtonRef }) {
    const revision = useAuthStore(state => state.sessionRevision);
    const ready = useAuthStore(state => currentMember(memberId, revision, state));
    return <>
        {onViewHistory && <div className="reserve-chat-history-actions">
            <button className="reserve-text-link" type="button" onClick={onViewHistory}>대화 기록 보기</button>
            {onViewAiHistory && <button className="reserve-text-link" type="button" ref={aiButtonRef} onClick={onViewAiHistory}>AI 대화 기록 보기</button>}
        </div>}
        <Disclosure label="첨부파일 캐시">
            {ready ? <AttachmentCache key={revision} memberId={memberId} revision={revision} />
                : <p role="status">로그인 상태를 확인해 주세요.</p>}
        </Disclosure>
    </>;
}
ChatPrivacySettings.propTypes = {
    memberId: memberType, onViewHistory: PropTypes.func, onViewAiHistory: PropTypes.func, aiButtonRef: PropTypes.object,
};
