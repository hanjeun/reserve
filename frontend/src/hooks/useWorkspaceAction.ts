import { useCallback, useContext } from 'react';
import { WorkspaceNavigationContext, type LeaveOptions } from '../components/layout/workspaceNavigation';

/** URL 필터·하위 메뉴처럼 컴포넌트를 바꾸는 사용자 동작도 같은 입력 보호를 사용한다. */
export default function useWorkspaceAction() {
    const guard = useContext(WorkspaceNavigationContext);
    return useCallback((action: () => void, options?: LeaveOptions) => guard ? guard.requestLeave(action, undefined, options) : Promise.resolve(action()).then(() => true), [guard]);
}
