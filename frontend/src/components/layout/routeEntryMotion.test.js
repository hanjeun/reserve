import { describe, expect, it, vi } from 'vitest';
import { applyRouteEntryMotion, clearRouteEntryMotion, resolveRouteEntryMotion, trackAccountEntry } from './routeEntryMotion';

const base = {
    previousPathname: '/stores',
    pathname: '/store/1',
    previousDiscoveryTabIndex: -1,
    currentDiscoveryTabIndex: -1,
    previousHistoryIndex: null,
    historyIndex: null,
    navigationType: 'PUSH',
    explicitDirection: undefined,
};

describe('resolveRouteEntryMotion', () => {
    it('skips the first render and query-only updates', () => {
        expect(resolveRouteEntryMotion({ ...base, previousPathname: null })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, pathname: '/stores' })).toBeNull();
    });

    it.each(['PUSH', 'POP'])('changes guide sections in place on %s and keeps entrances from other pages', navigationType => {
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/guide/user', pathname: '/guide/business', navigationType })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/guide/common/', pathname: '/guide/user', navigationType })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, pathname: '/guide/common', navigationType }))
            .toBe(navigationType === 'POP' ? 'from-left' : 'from-right');
    });

    it('uses tab order for discovery navigation', () => {
        expect(resolveRouteEntryMotion({
            ...base,
            previousPathname: '/', pathname: '/benefits',
            previousDiscoveryTabIndex: 0, currentDiscoveryTabIndex: 2,
        })).toBe('from-right');
        expect(resolveRouteEntryMotion({
            ...base,
            previousPathname: '/benefits', pathname: '/stores',
            previousDiscoveryTabIndex: 2, currentDiscoveryTabIndex: 1,
        })).toBe('from-left');
    });

    it('keeps a settled swipe from starting a second entrance but animates back navigation', () => {
        const swipe = { ...base, pathname: '/benefits', previousDiscoveryTabIndex: 1, currentDiscoveryTabIndex: 2, explicitDirection: 'swipe-settled' };
        expect(resolveRouteEntryMotion(swipe)).toBeNull();
        expect(resolveRouteEntryMotion({ ...swipe, navigationType: 'POP' })).toBe('from-right');
    });

    it('uses the actual history direction for back and forward navigation', () => {
        expect(resolveRouteEntryMotion({ ...base, previousHistoryIndex: 4, historyIndex: 3, navigationType: 'POP' }))
            .toBe('from-left');
        expect(resolveRouteEntryMotion({ ...base, previousHistoryIndex: 3, historyIndex: 4, navigationType: 'POP' }))
            .toBe('from-right');
    });

    it('accepts an explicit semantic back direction for replacement routes', () => {
        expect(resolveRouteEntryMotion({
            ...base, previousHistoryIndex: 3, historyIndex: 4, explicitDirection: 'from-left',
        })).toBe('from-left');
        expect(resolveRouteEntryMotion({ ...base, navigationType: 'POP', explicitDirection: 'from-right' }))
            .toBe('from-left');
        expect(resolveRouteEntryMotion({ ...base, navigationType: 'REPLACE', explicitDirection: 'from-left' }))
            .toBe('from-left');
    });

    it('does not slide when the search screen closes by submit, quick search or cancel', () => {
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/search', pathname: '/stores' })).toBeNull();
        expect(resolveRouteEntryMotion({
            ...base, previousPathname: '/search/', pathname: '/', navigationType: 'POP', previousHistoryIndex: 3, historyIndex: 2,
        })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/stores', pathname: '/search-results' })).toBe('from-right');
    });

    it('does not slide automatic replacements such as login redirects', () => {
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/my-page', pathname: '/login', navigationType: 'REPLACE' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/login', pathname: '/my-page', navigationType: 'REPLACE' })).toBeNull();
    });

    it('enters a detail only after a deliberate title navigation from messages', () => {
        const entry = { ...base, previousPathname: '/messages', explicitDirection: 'from-right' };
        expect(resolveRouteEntryMotion(entry)).toBe('from-right');
        expect(resolveRouteEntryMotion({ ...entry, previousPathname: '/messages/', pathname: '/profile/chat/42' })).toBe('from-right');
        expect(resolveRouteEntryMotion({ ...entry, explicitDirection: undefined })).toBeNull();
        expect(resolveRouteEntryMotion({ ...entry, navigationType: 'POP' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...entry, navigationType: 'REPLACE' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...entry, pathname: '/' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...entry, previousPathname: '/search' })).toBeNull();
    });

    it('leaves the mobile messages screen to its own open and close motion', () => {
        const base = { previousDiscoveryTabIndex: -1, currentDiscoveryTabIndex: -1, previousHistoryIndex: 3, historyIndex: 4 };
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/', pathname: '/messages', navigationType: 'PUSH' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/messages', pathname: '/', navigationType: 'POP', historyIndex: 2 })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/', pathname: '/messages/12', navigationType: 'PUSH' })).toBeNull();
        expect(resolveRouteEntryMotion({ ...base, previousPathname: '/', pathname: '/messagesx', navigationType: 'PUSH' })).toBe('from-right');
    });
});

describe('account menu history', () => {
    it('reverses the entry being left and clears a reused index after branching', () => {
        const entries = new Set();
        const visit = (previousHistoryIndex, historyIndex, navigationType, options) => trackAccountEntry(entries, {
            previousHistoryIndex, historyIndex, navigationType, pathnameChanged: true, ...options,
        });
        expect(visit(0, 1, 'PUSH', { fromAccount: true })).toBe(true);
        expect(visit(1, 1, 'REPLACE', { pathnameChanged: false })).toBe(true);
        expect(visit(1, 2, 'PUSH')).toBe(false);
        expect(visit(2, 1, 'POP')).toBe(false);
        expect(visit(1, 0, 'POP')).toBe(true);
        expect(visit(0, 1, 'POP')).toBe(true);
        expect(visit(1, 0, 'POP')).toBe(true);
        expect(visit(0, 1, 'PUSH')).toBe(false);
        expect(visit(1, 0, 'POP')).toBe(false);
    });

    it('clears account motion after a redirect or the end of the transition', () => {
        const content = document.createElement('main');
        const entries = new Set([1]);
        const options = { historyIndex: 1, pathnameChanged: true, navigationType: 'REPLACE' };
        expect(trackAccountEntry(entries, options)).toBe(false);
        applyRouteEntryMotion(content, { pathnameChanged: true, direction: 'from-right', accountEntry: true });
        expect(content).toHaveAttribute('data-account-entry');
        applyRouteEntryMotion(content, { pathnameChanged: false, direction: null, skeletonShown: true });
        expect(content).toHaveAttribute('data-account-entry');
        clearRouteEntryMotion(content);
        expect(content).not.toHaveAttribute('data-account-entry');
    });
});

describe('route entry lifetime', () => {
    it.each([
        ['data-account-entry', { accountEntry: true, direction: 'from-right' }],
        ['data-messages-entry', { messagesEntry: true, direction: null }],
    ])('does not replay %s when motion is re-enabled on the same page', (marker, options) => {
        const content = document.createElement('main');
        const enter = (pathnameChanged, reducedMotion) => applyRouteEntryMotion(content, { ...options, pathnameChanged, reducedMotion });
        enter(true, true);
        enter(false, false);
        expect(content).not.toHaveAttribute(marker);
        expect(content).not.toHaveClass('reserve-route-entry--from-right');
        enter(true, false);
        expect(content).toHaveAttribute(marker);
        enter(false, true);
        enter(false, false);
        expect(content).not.toHaveAttribute(marker);
        expect(content).not.toHaveClass('reserve-route-entry--from-right');
    });

    it('preserves an entrance through query-only view normalization without restarting it', () => {
        const content = document.createElement('main');
        applyRouteEntryMotion(content, { pathnameChanged: true, direction: 'from-right', skeletonShown: false });
        expect(content).toHaveClass('reserve-route-entry--from-right');
        applyRouteEntryMotion(content, { pathnameChanged: false, direction: null, skeletonShown: false });
        expect(content).toHaveClass('reserve-route-entry--from-right');
        clearRouteEntryMotion(content);
        applyRouteEntryMotion(content, { pathnameChanged: false, direction: null, skeletonShown: false });
        expect(content).not.toHaveClass('reserve-route-entry--from-right');
    });

    it('keeps one entrance on the stable parent through skeleton appearance and replacement', () => {
        const content = document.createElement('main');
        const measure = vi.spyOn(content, 'getBoundingClientRect');
        applyRouteEntryMotion(content, { pathnameChanged: true, direction: 'from-left', skeletonShown: true });
        expect(content).toHaveClass('reserve-route-entry--from-left');
        applyRouteEntryMotion(content, { pathnameChanged: false, direction: null, skeletonShown: true });
        expect(content).toHaveClass('reserve-route-entry--from-left');
        content.replaceChildren(document.createElement('p'));
        expect(measure).toHaveBeenCalledTimes(1);
        clearRouteEntryMotion(content);
        applyRouteEntryMotion(content, { pathnameChanged: false, direction: null, skeletonShown: true });
        expect(content).not.toHaveClass('reserve-route-entry--from-left');
    });

    it('never replays a persisted direction on document entry, even with a cached body', () => {
        const content = document.createElement('main');
        applyRouteEntryMotion(content, { pathnameChanged: true, direction: 'from-right', skeletonShown: false, documentEntry: true });
        expect(content).not.toHaveClass('reserve-route-entry--from-right');
    });

    it('clears the old direction on a route with its own motion', () => {
        const content = document.createElement('main');
        content.classList.add('reserve-route-entry--from-left');
        applyRouteEntryMotion(content, { pathnameChanged: true, direction: null, skeletonShown: false });
        expect(content).not.toHaveClass('reserve-route-entry--from-left');
    });
});
