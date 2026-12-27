import { expect, it, vi } from 'vitest';
import { lazyPublicPage, preloadInitialPage } from './publicPageLoader';

it('preloads only the matching public route and never treats registration as a store', () => {
    const store = vi.fn(async () => ({ default: () => null }));
    const guide = vi.fn(async () => ({ default: () => null }));
    lazyPublicPage('/store/:id', store);
    lazyPublicPage('/guide/user', guide);
    for (const path of ['/store/register', '/store/register/', '/store/3/edit', '/messages', '/oauth2/callback']) {
        preloadInitialPage(path);
    }
    expect(store).not.toHaveBeenCalled();
    expect(guide).not.toHaveBeenCalled();
    preloadInitialPage('/store/3');
    expect(store).toHaveBeenCalledOnce();
    expect(guide).not.toHaveBeenCalled();
    preloadInitialPage('/guide/user/');
    expect(guide).toHaveBeenCalledOnce();
});
