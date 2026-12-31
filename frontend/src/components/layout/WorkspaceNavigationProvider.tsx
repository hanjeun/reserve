import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import PropTypes from 'prop-types';
import { Button } from 'antd';
import { useLocation } from 'react-router-dom';
import useMessage from '../../hooks/useMessage';
import { installWorkspacePopGuard } from '../../utils/workspacePopGuard';
import { WorkspaceNavigationContext, type DraftState, type LeaveOptions } from './workspaceNavigation';
import { zIndex } from '../../styles/tokens';

type ReadDraft = () => DraftState;
type LeaveChoice = 'keep' | 'save' | 'discard';
type Confirmation = { settle: (choice: LeaveChoice) => void; dialog?: { destroy: () => void } };

const isWorkspace = (pathname: string) => /^\/(admin|business)\/?$/.test(pathname);

/** 사용자 이동만 확인한다. 인증 만료·강제 로그아웃 등의 자동 보호 이동은 그대로 둔다. */
export default function WorkspaceNavigationProvider({ children }: { children?: ReactNode }) {
    const location = useLocation();
    const { confirm, message } = useMessage();
    const drafts = useRef(new Map<string, ReadDraft>());
    const pendingConfirmation = useRef<Confirmation | null>(null);
    const popGuard = useRef<ReturnType<typeof installWorkspacePopGuard> | null>(null);
    const currentLocation = useRef(location);
    const dialogs = useRef({ confirm, message });
    const discardedStates = useRef(new WeakSet());

    useLayoutEffect(() => {
        currentLocation.current = location;
        dialogs.current = { confirm, message };
    }, [location, confirm, message]);
    useLayoutEffect(() => { popGuard.current?.sync(); }, [location.key, location.pathname, location.search, location.hash]);

    const states = useCallback((only?: ReadDraft) => {
        if (!only && !isWorkspace(currentLocation.current.pathname)) return [];
        const candidates = only ? [only()] : [...drafts.current.values()].map(read => read());
        return candidates.filter(item => !discardedStates.current.has(item) && (item.dirty || item.busy));
    }, []);
    const requestLeave = useCallback(async (action: () => void, only?: ReadDraft, { intent = 'navigate' }: LeaveOptions = {}) => {
        if (pendingConfirmation.current) return false;
        const affected = states(only);
        if (affected.some(item => item.busy)) {
            dialogs.current.message.info('저장·처리가 끝난 뒤 이동해주세요.');
            return false;
        }
        if (!affected.length) { action(); return true; }
        const canSave = affected.some(item => item.onSave);
        const hasDiscard = affected.some(item => !item.onSave);
        const moving = intent === 'navigate';
        const prompt = {
            navigate: ['저장하지 않은 변경을 버리고 이동할까요?', '변경 버리고 이동'],
            close: ['저장하지 않은 변경을 버리고 닫을까요?', '작성 취소'],
            reload: ['저장하지 않은 변경을 버리고 최신 내용을 다시 불러올까요?', '변경 버리고 다시 불러오기'],
        }[intent];
        let settle!: Confirmation['settle'];
        const decision = new Promise<LeaveChoice>(resolve => { settle = resolve; });
        const pending: Confirmation = { settle };
        pending.dialog = dialogs.current.confirm({
            title: '작성 중인 내용이 있어요',
            content: canSave ? (hasDiscard ? '임시저장하면 메일만 저장하고 다른 변경은 버려요. 작성 취소를 누르면 저장하지 않은 변경을 모두 버려요.'
                : '임시저장하면 이 브라우저에서 이어 쓸 수 있어요. 작성 취소를 누르면 저장하지 않은 변경만 사라져요.')
                : prompt[0],
            okText: canSave ? (moving ? '임시저장하고 이동' : '임시저장') : prompt[1],
            cancelText: '계속 작성',
            rootClassName: canSave ? 'reserve-draft-confirm-root' : undefined,
            footer: canSave ? (buttons: ReactNode) => <>
                <Button danger onClick={() => {
                    settle('discard');
                    pending.dialog?.destroy();
                }}>작성 취소</Button>
                {buttons}
            </> : undefined,
            zIndex: zIndex.modal + 200,
            onOk: () => settle(canSave ? 'save' : 'discard'), onCancel: () => settle('keep'),
        });
        pendingConfirmation.current = pending;
        try {
            const choice = await decision;
            if (choice === 'keep' || pendingConfirmation.current !== pending) return false;
            const latest = states(only);
            if (latest.some(item => item.busy)) return false;
            if (choice === 'save') {
                if (!hasDiscard && latest.some(item => item.dirty && !item.onSave)) return false;
                try { await Promise.all(latest.filter(item => item.dirty && item.onSave).map(item => item.onSave?.())); }
                catch {
                    dialogs.current.message.error('임시저장하지 못했어요. 다시 시도해주세요.');
                    return false;
                }
                if (pendingConfirmation.current !== pending) return false;
            }
            // 닫힘 렌더 전에 같은 폼의 이동 확인이 다시 뜨지 않게 한다.
            if (only && intent === 'close') latest.forEach(item => discardedStates.current.add(item));
            if (moving) (choice === 'save' ? states(only) : latest).forEach(item => {
                discardedStates.current.add(item);
                item.onDiscard?.();
            });
            pendingConfirmation.current = null;
            action();
            return true;
        } finally {
            if (pendingConfirmation.current === pending) pendingConfirmation.current = null;
        }
    }, [states]);

    const register = useCallback((id: string, read: ReadDraft) => {
        drafts.current.set(id, read);
        return () => drafts.current.delete(id);
    }, []);

    useEffect(() => {
        popGuard.current = installWorkspacePopGuard({ browser: window, shouldBlock: () => states().length > 0, requestLeave });
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (!states().some(state => !state.allowUnload)) return;
            event.preventDefault(); event.returnValue = '';
        };
        // Link의 state와 원래 클릭 동작을 보존해 다시 실행한다. 새 탭·다운로드는 막지 않는다.
        const allowedLinks = new WeakSet();
        const onClick = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !states().length) return;
            const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
            if (!anchor || anchor.hasAttribute('download') || anchor.target && anchor.target !== '_self') return;
            if (allowedLinks.has(anchor)) { allowedLinks.delete(anchor); return; }
            const target = new URL(anchor.href, window.location.href);
            if (target.origin !== window.location.origin || target.href === window.location.href) return;
            if (anchor.closest('.reserve-workspace-navigation')) return;
            event.preventDefault(); event.stopImmediatePropagation();
            void requestLeave(() => {
                if (!anchor.isConnected) return;
                allowedLinks.add(anchor); anchor.click();
            });
        };
        window.addEventListener('beforeunload', beforeUnload);
        document.addEventListener('click', onClick, true);
        return () => {
            popGuard.current?.dispose(); popGuard.current = null;
            window.removeEventListener('beforeunload', beforeUnload);
            document.removeEventListener('click', onClick, true);
            const pending = pendingConfirmation.current;
            pendingConfirmation.current = null;
            pending?.settle('keep'); pending?.dialog?.destroy();
        };
    }, [states, requestLeave]);

    const value = useMemo(() => ({ register, requestLeave }), [register, requestLeave]);
    return <WorkspaceNavigationContext.Provider value={value}>{children}</WorkspaceNavigationContext.Provider>;
}
WorkspaceNavigationProvider.propTypes = { children: PropTypes.node };
