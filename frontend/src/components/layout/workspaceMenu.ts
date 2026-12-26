import { createContext } from 'react';

type MenuControl = {
    owner: string;
    pathname: string;
    title: string;
    mobile: boolean;
    expanded: boolean;
    buttonId: string;
    controlsId?: string;
    toggle: () => void;
};
export type WorkspaceMenu = {
    control: MenuControl | null;
    publish: (control: MenuControl) => void;
    clear: (owner: string) => void;
    inputModality: 'keyboard' | 'pointer';
};

export const WorkspaceMenuContext = createContext<WorkspaceMenu | null>(null);

export const isWorkspacePath = (pathname: string, role?: string | null) => /^\/(admin|business|drafts)\/?$/.test(pathname)
    || (role === 'USER' && /^\/my-stores\/?$/.test(pathname));
