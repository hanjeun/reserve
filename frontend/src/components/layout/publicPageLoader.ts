import { lazy, type ComponentType } from 'react';
import { matchPath } from 'react-router-dom';
import { loadPageModule } from '../../utils/chunkReload';

const loaders = new Map<string, () => Promise<unknown>>();
type DirectoryPage = 'PublicProfile' | 'MyStores';

export function lazyPage<Page extends ComponentType>(load: () => Promise<{ default: Page }>, page?: DirectoryPage) {
    return lazy(() => loadPageModule(load, () => {
        // WebKit이 같은 URL의 실패를 기억할 때만 현재 빌드의 모듈을 새 URL로 요청해요.
        if (!page || !import.meta.env.PROD) return load();
        const asset = document.head.querySelector<HTMLMetaElement>(`meta[name="reserve-page-${page}"]`)?.content;
        if (!asset || !new RegExp(`^/assets/${page}-[a-zA-Z0-9_-]+\\.js$`).test(asset)) return load();
        const url = new URL(asset, window.location.origin);
        url.searchParams.set('retry', String(performance.timeOrigin));
        return import(/* @vite-ignore */ url.href);
    }));
}

export function lazyPublicPage<Page extends ComponentType>(path: string, load: () => Promise<{ default: Page }>, page?: DirectoryPage) {
    loaders.set(path, load);
    return lazyPage(load, page);
}

export function preloadInitialPage(pathname: string) {
    // 보호 경로가 공개 상세 경로의 :id로 잡히지 않게 해요.
    if (matchPath('/store/register', pathname)) return;
    for (const [path, load] of loaders) {
        if (!matchPath(path, pathname)) continue;
        // 미리 읽기의 실패를 React.lazy에 남기지 않아 렌더 때 다시 시도할 수 있어요.
        void loadPageModule(load, false).catch(() => null);
        return;
    }
}
