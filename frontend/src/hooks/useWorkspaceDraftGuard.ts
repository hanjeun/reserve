import { useCallback, useContext, useId, useLayoutEffect, useRef } from 'react';
import { WorkspaceNavigationContext, type DraftState, type LeaveOptions } from '../components/layout/workspaceNavigation';

type Flag = boolean | (() => boolean);
type DraftOptions = Pick<DraftState, 'onSave' | 'onDiscard'> & {
    dirty?: Flag;
    busy?: Flag;
    allowUnload?: Flag;
};

/** 실제 미저장·처리 중 상태만 공통 이동 관문에 등록한다. */
export default function useWorkspaceDraftGuard({ dirty = false, busy = false, allowUnload = false, onDiscard, onSave }: DraftOptions) {
    const guard = useContext(WorkspaceNavigationContext);
    const id = useId();
    const state = useRef<DraftState>({ dirty: false, busy: false, onDiscard });
    useLayoutEffect(() => {
        state.current = { get dirty() { return typeof dirty === 'function' ? dirty() : dirty; },
            get busy() { return typeof busy === 'function' ? busy() : busy; },
            get allowUnload() { return typeof allowUnload === 'function' ? allowUnload() : allowUnload; }, onDiscard, onSave };
    }, [dirty, busy, allowUnload, onDiscard, onSave]);
    useLayoutEffect(() => guard?.register(id, () => state.current), [guard, id]);
    return useCallback((action: () => void, options?: LeaveOptions) => guard ? guard.requestLeave(action, () => state.current, options) : Promise.resolve(action()).then(() => true), [guard]);
}
