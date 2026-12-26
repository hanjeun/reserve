import { lazy, type ComponentType } from 'react';
import { matchPath } from 'react-router-dom';

const loaders = new Map<string, () => Promise<unknown>>();

export function lazyPublicPage<Page extends ComponentType>(path: string, load: () => Promise<{ default: Page }>) {
    loaders.set(path, load);
    return lazy(load);
}

export function preloadInitialPage(pathname: string) {
    // 보호 경로가 공개 상세 경로의 :id로 잡히지 않게 해요.
    if (matchPath('/store/register', pathname)) return;
    for (const [path, load] of loaders) {
        if (!matchPath(path, pathname)) continue;
        // 미리 읽기의 실패를 React.lazy에 남기지 않아 렌더 때 다시 시도할 수 있어요.
        void load().catch(() => null);
        return;
    }
}
