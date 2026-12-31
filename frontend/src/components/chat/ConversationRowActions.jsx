import { useEffect, useId, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { DeleteOutlined, EyeInvisibleOutlined, EyeOutlined, LogoutOutlined } from '../common/icons';
import { conversationConfirmation, useConversationConfirmation } from './conversationConfirmation';
import Button from '../common/Button';
import { useMessage } from '../../hooks';

const ACTION_WIDTH = 96;
const REVEAL_DISTANCE = 32;
const ROW_EDGE_INSET = 12;
const DRAG_OFFSET = '--reserve-messenger-row-drag-offset';

export default function ConversationRowActions({ children, title, hidden = false, onVisibilityChange, onLeave, onClear, clearDisabled = false }) {
    const [side, setSide] = useState(0);
    const [dragging, setDragging] = useState(false);
    const [pending, setPending] = useState(null);
    const root = useRef(null);
    const gesture = useRef(null);
    const suppressClick = useRef(false);
    const busy = useRef(false);
    const mounted = useRef(true);
    const instructionsId = useId();
    const { confirm, message } = useMessage();
    const confirmation = useConversationConfirmation(confirm, clearDisabled);
    const leftAction = onClear ? 'clear' : 'visibility';
    const leftEnabled = !onClear || !clearDisabled;
    const visibilityLabel = onClear ? '내용 삭제' : hidden ? '복원' : '숨기기';
    const visibilityIcon = onClear ? <DeleteOutlined aria-hidden="true" />
        : hidden ? <EyeOutlined aria-hidden="true" /> : <EyeInvisibleOutlined aria-hidden="true" />;
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    if (!leftEnabled && side < 0) setSide(0);
    useEffect(() => {
        if (!side) return undefined;
        const closeOutside = event => {
            if (!root.current?.contains(event.target)) setSide(0);
        };
        document.addEventListener('pointerdown', closeOutside);
        return () => document.removeEventListener('pointerdown', closeOutside);
    }, [side]);

    const offsetAt = (start, dx) => {
        const enabled = start.direction > 0 ? onLeave : leftEnabled;
        const limit = enabled ? start.limit : 0;
        return start.direction * Math.min(limit, Math.max(0, (start.origin + dx) * start.direction));
    };
    const endGesture = (cancelled, releaseX) => {
        const start = gesture.current;
        if (!start) return;
        gesture.current = null;
        if (start.axis === 'x') {
            root.current?.style.removeProperty(DRAG_OFFSET);
            setDragging(false);
            const dx = cancelled ? 0 : releaseX - start.x;
            const offset = cancelled ? 0 : offsetAt(start, dx);
            const direction = Math.sign(offset);
            const distance = (start.origin + dx) * direction;
            const fullDistance = Math.max(116, start.width * 0.6);
            const reachedEdge = start.bounds?.width > 0 && (direction > 0
                ? releaseX >= start.bounds.right - ROW_EDGE_INSET
                : releaseX <= start.bounds.left + ROW_EDGE_INSET);
            if (direction && dx * direction >= REVEAL_DISTANCE
                && (distance >= fullDistance || (reachedEdge && distance >= start.limit))) {
                setSide(0);
                root.current?.querySelector('.reserve-messenger-row')?.focus({ preventScroll: true });
                confirmAction(direction > 0 ? 'leave' : leftAction);
            } else {
                setSide(Math.abs(offset) >= REVEAL_DISTANCE ? direction : 0);
            }
        }
        if (root.current?.hasPointerCapture?.(start.id)) root.current.releasePointerCapture(start.id);
    };
    const pointerDown = event => {
        if (event.isPrimary !== false && !gesture.current) suppressClick.current = false;
        if (busy.current || confirmation.isOpen() || event.button > 0) return;
        if (event.isPrimary === false || gesture.current) {
            endGesture(true);
            setSide(0);
            return;
        }
        if (event.target.closest('.reserve-messenger-row')) {
            const bounds = root.current?.getBoundingClientRect();
            const width = bounds?.width || root.current?.clientWidth || ACTION_WIDTH * 2;
            const limit = Math.min(ACTION_WIDTH, width / 2);
            gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
                axis: null, direction: side, origin: side * limit, limit, width, bounds };
        }
    };
    const pointerMove = event => {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 10) {
            start.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
            if (start.axis === 'x') {
                start.direction ||= Math.sign(dx);
                if (event.pointerType !== 'touch') root.current?.setPointerCapture?.(event.pointerId);
                setDragging(true);
            }
        }
        if (start.axis !== 'x') return;
        suppressClick.current = true;
        if (event.pointerType !== 'touch') event.preventDefault();
        // 한 제스처는 한쪽 동작만 열고, 길게 밀었는지는 손가락 이동으로 판단한다.
        const offset = offsetAt(start, dx);
        root.current?.style.setProperty(DRAG_OFFSET, `${offset}px`);
        setSide(Math.sign(offset));
    };
    const pointerEnd = event => {
        if (gesture.current?.id === event.pointerId) endGesture(false, event.clientX);
    };
    const pointerCancel = event => {
        if (gesture.current?.id === event.pointerId) endGesture(true);
    };
    const runAction = async action => {
        if (busy.current || !mounted.current || (action === 'clear' && clearDisabled)) return;
        busy.current = true;
        setPending(action);
        const returnFocus = root.current?.closest('.reserve-messenger')?.querySelector('.reserve-messenger-list-heading [aria-pressed]');
        try {
            if (action === 'leave') await onLeave();
            else if (action === 'clear') await onClear();
            else await onVisibilityChange(!hidden);
            if (mounted.current) setSide(0);
            if (returnFocus?.isConnected && (document.activeElement === document.body || root.current?.contains(document.activeElement))) returnFocus.focus();
        } catch {
            if (mounted.current) message.error(action === 'leave' ? '채팅방에서 나가지 못했어요. 다시 시도해주세요.'
                : action === 'clear' ? '대화를 지우지 못했어요. 다시 시도해주세요.'
                : '대화 표시를 변경하지 못했어요. 다시 시도해주세요.');
        } finally {
            busy.current = false;
            if (mounted.current) setPending(null);
        }
    };
    const confirmAction = action => {
        if (confirmation.isOpen() || busy.current || (action === 'clear' && clearDisabled)) return;
        const leaving = action === 'leave';
        const row = root.current?.querySelector('.reserve-messenger-row');
        const fallback = root.current?.nextElementSibling?.querySelector('.reserve-messenger-row')
            ?? root.current?.previousElementSibling?.querySelector('.reserve-messenger-row')
            ?? root.current?.closest('.reserve-messenger')?.querySelector('.reserve-messenger-mobile-back, .reserve-messenger-list-heading [aria-pressed]');
        row?.focus({ preventScroll: true });
        setSide(0);
        confirmation.open(action, {
            ...(leaving || onClear ? conversationConfirmation(leaving, Boolean(onClear)) : {
                title: hidden ? '대화를 목록에 복원할까요?' : '대화를 목록에서 숨길까요?',
                content: hidden ? '대화 목록에서 다시 볼 수 있어요.' : '숨긴 대화에서 다시 볼 수 있어요.',
                okText: visibilityLabel,
            }),
            onOk: () => runAction(action),
            afterClose: () => {
                const target = row?.isConnected ? row : fallback;
                if (target?.isConnected && (document.activeElement === document.body || root.current?.contains(document.activeElement))) {
                    target.focus({ preventScroll: true });
                }
            },
        });
    };
    const actionVisible = Boolean(side) && !dragging;
    const visibilityVisible = actionVisible && side < 0;
    const leaveVisible = actionVisible && side > 0;
    const handleKeyDown = event => {
        if (event.key === 'Escape' && side) {
            event.preventDefault();
            event.stopPropagation();
            setSide(0);
            root.current?.querySelector('.reserve-messenger-row')?.focus();
            return;
        }
        if (!event.target.matches('.reserve-messenger-row') || gesture.current || busy.current || confirmation.isOpen()) return;
        if (event.key === 'ArrowLeft' && leftEnabled) setSide(-1);
        else if (event.key === 'ArrowRight' && onLeave) setSide(1);
        else return;
        event.preventDefault();
        event.stopPropagation();
    };
    return <div ref={root} className="reserve-messenger-row-actions" data-discovery-swipe-ignore="true"
        role="group" aria-describedby={instructionsId}
        style={{ '--reserve-messenger-row-action-width': `min(${ACTION_WIDTH}px, 50%)` }}
        data-dragging={dragging || undefined}
        data-reveal={side < 0 ? 'left' : side > 0 ? 'right' : undefined}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerCancel}
        onLostPointerCapture={event => {
            // 터치 대상의 포인터를 행으로 옮길 때 첫 대상에서도 캡처 해제가 발생한다.
            if (event.target === event.currentTarget) pointerCancel(event);
        }}
        onPointerLeave={event => {
            if (event.pointerType === 'mouse' && gesture.current?.axis !== 'x') pointerCancel(event);
        }}
        onDragStart={event => {
            if (gesture.current) event.preventDefault();
        }}
        onClickCapture={event => {
            if (suppressClick.current && event.detail !== 0) {
                suppressClick.current = false;
                event.preventDefault();
                event.stopPropagation();
            }
        }}
        onKeyDown={handleKeyDown}
        onBlur={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setSide(0);
        }}>
        <span id={instructionsId} className="reserve-messenger-sr-only">
            {[leftEnabled && `왼쪽 방향키로 ${visibilityLabel}`, onLeave && '오른쪽 방향키로 나가기'].filter(Boolean).join(', ')} 버튼을 열고 Tab 키로 이동할 수 있어요.
        </span>
        <div className="reserve-messenger-row-front">{children}</div>
        <div className="reserve-messenger-row-swipe-action reserve-messenger-row-visibility"
            inert={!visibilityVisible || undefined} aria-hidden={!visibilityVisible}>
            <Button variant={onClear ? 'ghost-sm-danger' : 'ghost-sm'} size="sm" loading={pending === leftAction} disabled={!leftEnabled || pending !== null} tabIndex={visibilityVisible ? undefined : -1}
                onClick={() => onClear ? confirmAction('clear') : runAction('visibility')}
                aria-label={`${title} ${visibilityLabel}`}>
                {visibilityIcon}{visibilityLabel}
            </Button>
        </div>
        {onLeave && <div className="reserve-messenger-row-swipe-action reserve-messenger-row-leave"
            inert={!leaveVisible || undefined} aria-hidden={!leaveVisible}>
            <Button variant="ghost-sm-danger" size="sm" icon={<LogoutOutlined aria-hidden="true" />} loading={pending === 'leave'} disabled={pending !== null} tabIndex={leaveVisible ? undefined : -1}
                onClick={() => confirmAction('leave')}
                aria-label={`${title} 채팅방 나가기`}>
                나가기
            </Button>
        </div>}
    </div>;
}

ConversationRowActions.propTypes = {
    children: PropTypes.node.isRequired, title: PropTypes.string.isRequired,
    hidden: PropTypes.bool, onVisibilityChange: PropTypes.func, onLeave: PropTypes.func, onClear: PropTypes.func, clearDisabled: PropTypes.bool,
};
