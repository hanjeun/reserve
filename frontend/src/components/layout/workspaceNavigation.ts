import { createContext } from 'react';

export type DraftState = {
    dirty: boolean;
    busy: boolean;
    allowUnload?: boolean;
    onDiscard?: () => void;
    onSave?: () => void | Promise<void>;
};
export type LeaveOptions = { intent?: 'navigate' | 'close' | 'reload' };
type WorkspaceGuard = {
    register: (id: string, read: () => DraftState) => () => void;
    requestLeave: (action: () => void, only?: () => DraftState, options?: LeaveOptions) => Promise<boolean>;
};

export const WorkspaceNavigationContext = createContext<WorkspaceGuard | null>(null);
