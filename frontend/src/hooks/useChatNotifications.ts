import { useCallback, useEffect, useRef, useState } from 'react';
import useAuthStore from '../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../store/useMessengerStore';
import { createChatNotifier, type NotificationBatch, type NotificationState } from '../utils/chatNotifications';
import { chatNotificationOptions } from './useChatPreferences';

type Notifier = ReturnType<typeof createChatNotifier>;
const OFF: NotificationState = { status: 'off', enabled: false, permission: 'default' };

/** 열린 메신저의 PC 세션 알림. 초기 이력·닫힌 패널·다른 로그인 세션에는 알리지 않는다. */
export default function useChatNotifications(onOpen?: (roomId: number) => void) {
    const user = useAuthStore(state => state.user);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const identity = messengerIdentityOf({ user, sessionRevision });
    const notifierRef = useRef<Notifier | null>(null);
    const onOpenRef = useRef(onOpen);
    const [snapshot, setSnapshot] = useState<{ identity: string | null; state: NotificationState }>({ identity: null, state: OFF });

    useEffect(() => { onOpenRef.current = onOpen; }, [onOpen]);
    useEffect(() => {
        const instance = createChatNotifier({
            onOpen: roomId => {
                if (notifierRef.current === instance
                    && messengerIdentityOf(useAuthStore.getState()) === identity) {
                    onOpenRef.current?.(roomId);
                }
            },
            onStateChange: state => {
                if (notifierRef.current === instance) setSnapshot({ identity, state });
            },
        });
        notifierRef.current = instance;
        setSnapshot({ identity, state: instance.getState() });
        return () => {
            if (notifierRef.current === instance) notifierRef.current = null;
            instance.dispose();
        };
    }, [identity]);

    const enable = useCallback(async () => {
        const instance = notifierRef.current;
        if (!instance || messengerIdentityOf(useAuthStore.getState()) !== identity) return;
        // enable을 클릭 핸들러 안에서 즉시 호출해야 브라우저의 사용자 제스처가 유지된다.
        const state = await instance.enable();
        if (notifierRef.current === instance) setSnapshot({ identity, state });
    }, [identity]);
    const disable = useCallback(() => {
        const instance = notifierRef.current;
        if (instance) setSnapshot({ identity, state: instance.disable() });
    }, [identity]);
    const notify = useCallback((payload: NotificationBatch) => {
        if (messengerIdentityOf(useAuthStore.getState()) !== identity) return false;
        const { mutedRoomIds, sessionIdentity } = useMessengerStore.getState();
        if (sessionIdentity !== identity) return false;
        const { quiet, silent } = chatNotificationOptions();
        return notifierRef.current?.notify({ ...payload, silent, muted: quiet || mutedRoomIds.has(payload?.roomId) }) ?? false;
    }, [identity]);

    return { state: snapshot.identity === identity ? snapshot.state : OFF, enable, disable, notify };
}
