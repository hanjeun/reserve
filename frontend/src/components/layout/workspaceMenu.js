import { createContext } from 'react';

export const WorkspaceMenuContext = createContext(null);

export const isWorkspacePath = (pathname, role) => /^\/(admin|business|drafts)\/?$/.test(pathname)
    || (role === 'USER' && /^\/my-stores\/?$/.test(pathname));
