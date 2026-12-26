import { useCallback, useMemo, useState, type ReactNode } from 'react';
import PropTypes from 'prop-types';
import { WorkspaceMenuContext, type WorkspaceMenu } from './workspaceMenu';
import useInputModality from '../../hooks/useInputModality';

/** 현재 작업 화면이 헤더 메뉴를 제어한다. 로딩 화면과 이전 화면의 정리는 현재 메뉴를 덮지 않는다. */
export default function WorkspaceMenuProvider({ children }: { children?: ReactNode }) {
    const [control, setControl] = useState<WorkspaceMenu['control']>(null);
    const modality = useInputModality();
    const inputModality = modality === 'keyboard' ? 'keyboard' : 'pointer';
    const publish = useCallback<WorkspaceMenu['publish']>(next => setControl(next), []);
    const clear = useCallback<WorkspaceMenu['clear']>(owner => setControl(current => current?.owner === owner ? null : current), []);
    const value = useMemo<WorkspaceMenu>(() => ({ control, publish, clear, inputModality }), [control, publish, clear, inputModality]);
    return <WorkspaceMenuContext.Provider value={value}>{children}</WorkspaceMenuContext.Provider>;
}
WorkspaceMenuProvider.propTypes = { children: PropTypes.node };
