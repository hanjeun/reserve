import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { Dropdown } from 'antd';
import { DeleteOutlined, EyeInvisibleOutlined, EyeOutlined, FlagOutlined, LogoutOutlined, MoreOutlined, StopOutlined, UnlockOutlined } from '../common/icons';
import useDropdownFocus from '../../hooks/useDropdownFocus';
import { conversationConfirmation, useConversationConfirmation } from './conversationConfirmation';
import { useMessage } from '../../hooks';
import { chatService } from '../../services';
import useAuthStore from '../../store/useAuthStore';
import ChatReportDialog from './ChatReportDialog';
import Tooltip from '../common/Tooltip';

/** 목록 표시, 차단과 신고는 대화 종류에 맞춰 제공한다. */
const ChatModerationMenu = ({ thread, onChanged, onHidden, onClear, onLeave, clearDisabled = false, hidden = false, pending = false, disabled = false }) => {
    const { message, confirm } = useMessage();
    const confirmation = useConversationConfirmation(confirm, clearDisabled);
    const [reportOpen, setReportOpen] = useState(false);
    const menuFocus = useDropdownFocus();
    const ready = thread?.viewerRole === 'MEMBER' || thread?.viewerRole === 'OWNER';
    // 가게 문의는 대화를 불러오는 동안에도 X 와 함께 자리를 지킨다(비활성). 불러온 뒤 튀어나오지 않게 한다.
    if (!ready && !pending) return null;
    if (!ready || disabled) {
        return (
            <button type="button" className="reserve-chat-icon-button" aria-label="대화 관리" disabled>
                <MoreOutlined />
            </button>
        );
    }

    const viewerRole = thread.viewerRole === 'OWNER' ? 'OWNER' : 'MEMBER';
    const direct = thread.type === 'DIRECT';
    const blockedByOther = thread.blocked && !thread.blockedByMe;
    const changeBlock = () => {
        const revision = useAuthStore.getState().sessionRevision;
        const nextBlocked = !thread.blockedByMe;
        confirm({
            title: nextBlocked ? '대화를 차단할까요?' : '차단을 해제할까요?',
            content: nextBlocked
                ? direct ? '차단하면 새 메시지 교환이 멈춰요. 이전 대화는 계속 볼 수 있어요.'
                    : '차단하면 양쪽 모두 새 메시지를 보낼 수 없어요. 이전 대화와 신고 기록은 그대로 보존돼요.'
                : '상대방도 차단한 상태라면 내 차단을 풀어도 메시지는 계속 보낼 수 없어요.',
            okText: nextBlocked ? '차단' : '차단 해제',
            okButtonProps: nextBlocked ? { danger: true } : undefined,
            onOk: async () => {
                if (revision !== useAuthStore.getState().sessionRevision) return;
                try {
                    await chatService.setBlocked(thread.roomId, viewerRole, nextBlocked);
                    if (revision !== useAuthStore.getState().sessionRevision) return;
                    message.success(nextBlocked ? '대화를 차단했어요.' : '내 차단을 해제했어요.');
                    onChanged?.();
                } catch {
                    if (revision === useAuthStore.getState().sessionRevision) message.error('차단 상태를 변경하지 못했어요.');
                }
            },
        });
    };

    const changeVisibility = () => {
        const revision = useAuthStore.getState().sessionRevision;
        confirm({ title: hidden ? '대화를 목록에 복원할까요?' : '내 목록에서 대화를 숨길까요?',
            content: direct ? '이전 메시지는 숨긴 대화에서 볼 수 있어요. 새 메시지가 오면 대화 목록에 다시 표시돼요.'
                : '상대방 화면과 원문·신고 자료는 삭제되지 않아요. 숨긴 대화에서 이전 내용을 확인하거나 신고할 수 있으며 새 메시지가 오면 다시 표시돼요.',
            okText: hidden ? '복원' : '숨기기',
            onOk: async () => {
                if (revision !== useAuthStore.getState().sessionRevision) return;
                try {
                    await chatService.setHidden(thread.roomId, viewerRole, !hidden);
                    if (revision !== useAuthStore.getState().sessionRevision) return;
                    onHidden?.();
                    message.success(hidden ? '대화를 복원했어요.' : '내 목록에서 숨겼어요.');
                } catch { if (revision === useAuthStore.getState().sessionRevision) message.error('대화 표시 상태를 변경하지 못했어요.'); }
            },
        });
    };

    const confirmRemoval = async leave => {
        const revision = useAuthStore.getState().sessionRevision;
        // AntD의 비동기 확인은 실행 실패 시 모달을 유지하고 같은 요청을 다시 시도할 수 있게 한다.
        await confirmation.open(leave ? 'leave' : 'clear', {
            ...conversationConfirmation(leave),
            onOk: async () => {
                if (revision !== useAuthStore.getState().sessionRevision) return;
                try {
                    await (leave ? onLeave : onClear)(thread);
                } catch (error) {
                    if (revision !== useAuthStore.getState().sessionRevision) return;
                    message.error(leave ? '채팅방에서 나가지 못했어요. 다시 시도해주세요.' : '대화를 지우지 못했어요. 다시 시도해주세요.');
                    throw error;
                }
            },
        });
    };

    let blockLabel = '대화 차단';
    if (thread.blockedByMe) blockLabel = '내 차단 해제';
    else if (blockedByOther) blockLabel = '상대방이 차단한 대화';
    const items = [
        { key: 'visibility', icon: hidden ? <EyeOutlined /> : <EyeInvisibleOutlined />, label: hidden ? '대화 복원' : '내 목록에서 숨기기' },
        ...(['STORE', 'DIRECT'].includes(thread.type) ? [
        {
            key: 'block',
            icon: thread.blockedByMe ? <UnlockOutlined /> : <StopOutlined />,
            label: blockLabel,
            disabled: blockedByOther,
        },
        ] : []),
        ...(thread.type === 'STORE' ? [{ key: 'report', icon: <FlagOutlined />, label: '대화 신고' }] : []),
        ...(onClear ? [{ key: 'clear', icon: <DeleteOutlined />, label: '대화 내용 삭제', danger: true, disabled: clearDisabled }] : []),
        ...(onLeave ? [{ key: 'leave', icon: <LogoutOutlined />, label: '채팅방 나가기' }] : []),
    ];

    return (
        <>
            <Dropdown
                trigger={['click']}
                {...menuFocus}
                menu={{
                    items,
                    onClick: ({ key }) => {
                        if (key === 'block') changeBlock();
                        if (key === 'report') setReportOpen(true);
                        if (key === 'visibility') changeVisibility();
                        if (key === 'clear' || key === 'leave') confirmRemoval(key === 'leave');
                    },
                }}
            >
                {/* 닫기 도구와 같은 44px 클릭 영역을 사용한다. */}
                <Tooltip title="대화 관리"><button type="button" className="reserve-chat-icon-button" aria-haspopup="menu" aria-label="대화 관리">
                    <MoreOutlined />
                </button></Tooltip>
            </Dropdown>
            {reportOpen && <ChatReportDialog roomId={thread.roomId} viewerRole={viewerRole} onClose={() => setReportOpen(false)} />}
        </>
    );
};

ChatModerationMenu.propTypes = {
    pending: PropTypes.bool,
    disabled: PropTypes.bool,
    thread: PropTypes.object,
    onChanged: PropTypes.func,
    onHidden: PropTypes.func,
    onClear: PropTypes.func,
    clearDisabled: PropTypes.bool,
    onLeave: PropTypes.func,
    hidden: PropTypes.bool,
};

export default ChatModerationMenu;
