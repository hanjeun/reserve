import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useMessage from './useMessage';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import { breakpoints } from '../styles/tokens';

export default function useDirectProfileChat(publicId?: string | null) {
    const navigate = useNavigate();
    const { message } = useMessage();
    const request = useRef<AbortController | null>(null);
    const [openingFor, setOpeningFor] = useState<string | null>(null);
    useEffect(() => () => {
        request.current?.abort();
        request.current = null;
    }, [publicId]);
    const openConversation = async () => {
        if (!publicId || request.current) return;
        const pending = new AbortController();
        request.current = pending;
        const { epoch } = currentSession();
        const active = () => !pending.signal.aborted && isCurrentSession(epoch);
        setOpeningFor(publicId);
        try {
            const { default: chatService } = await import('../services/chatService');
            if (!active()) return;
            const room = await chatService.openDirectProfile(publicId, pending.signal);
            if (!active()) return;
            if (room?.type !== 'DIRECT' || !Number.isSafeInteger(room.roomId) || room.roomId < 1) {
                throw new Error('대화 정보를 확인할 수 없어요.');
            }
            if (window.innerWidth < breakpoints.tablet) navigate(`/messages?directRoomId=${room.roomId}`);
            else {
                const { default: useMessengerStore } = await import('../store/useMessengerStore');
                if (!active()) return;
                useMessengerStore.getState().select({ kind: 'direct', roomId: room.roomId });
                useMessengerStore.setState({ open: true });
            }
        } catch (error) {
            if (active()) message.error((error as { message?: string }).message || '대화를 열 수 없어요.');
        } finally {
            if (request.current === pending) {
                request.current = null;
                setOpeningFor(null);
            }
        }
    };
    return { openConversation, opening: Boolean(publicId && openingFor === publicId) };
}
