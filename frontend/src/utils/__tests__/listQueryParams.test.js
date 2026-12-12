import { describe, expect, it } from 'vitest';
import { normalizeListQueryParams } from '../listQueryParams';

const clean = (pathname, search) => normalizeListQueryParams(pathname, new URLSearchParams(search)).toString();

describe('list URL conventions', () => {
    it('내 공간의 예약 현황은 실제 날짜와 허용된 메뉴만 유지해요', () => {
        const valid = clean('/my-stores', 'tab=reservations&date=2028-02-29&view=list&slotSort=seats');
        expect(valid).toContain('tab=reservations&date=2028-02-29&view=list&slotSort=seats');
        expect(clean('/my-stores', 'tab=customers&date=2026-02-29&slotSort=missing')).not.toMatch(/tab=|date=|slotSort=/);
    });

    it.each([
        ['/stores', { view: 'cards', sort: 'recommended', domain: 'all', page: '1' }],
        ['/my-stores', { view: 'cards', sort: 'recent', domain: 'all' }],
        ['/my-favorites', { view: 'cards', kind: 'all' }],
        ['/my-reservations', { view: 'list', tab: 'reservation', status: 'all', sort: 'recent' }],
        ['/waiting', { view: 'cards', status: 'all', sort: 'recommended', page: '1' }],
        ['/benefits', { newsType: 'all', period: 'ONGOING', page: '1' }],
        ['/feed', { view: 'all', page: '1', region: 'all' }],
        ['/feed/u/author-id', { page: '1' }], ['/profile/author-id', { page: '1' }],
    ])('shows every default selection on %s and retains it on refresh', (pathname, expected) => {
        const normalized = normalizeListQueryParams(pathname, new URLSearchParams());
        expect(Object.fromEntries(normalized)).toEqual(expected);
        expect(normalizeListQueryParams(pathname, normalized).toString()).toBe(normalized.toString());
    });

    it.each(['stores', 'posts', 'news'])('retains the unified likes filter %s', kind => {
        expect(clean('/my-favorites', `kind=${kind}&view=list`)).toBe(`kind=${kind}&view=list`);
    });

    it('preserves drafts and an explicit page instead of interpreting feed view as cards/list', () => {
        expect(clean('/feed', 'view=drafts&page=3&utm_source=guide')).toBe('view=drafts&page=3&utm_source=guide');
        expect(clean('/benefits', 'newsType=EVENT&period=ALL&page=2')).toBe('newsType=EVENT&period=all&page=2');
    });

    it.each(['/stores', '/waiting'])('keeps the explicit all-region choice separate from a remembered region on %s', path => {
        const normalized = normalizeListQueryParams(path, new URLSearchParams('region=&view=list&keyword='));
        expect(normalized.get('region')).toBe('all');
        expect(normalized.get('view')).toBe('list');
        expect(normalized.has('keyword')).toBe(false);
    });

    it('preserves search, district, nondefault sorting and distance coordinates', () => {
        const input = new URLSearchParams({ view: 'cards', keyword: '공방', region: '서울특별시 종로구', domain: 'OTHER',
            sort: 'distance', lat: '37.57', lng: '126.98', page: '2', utm_source: 'link' });
        expect(normalizeListQueryParams('/stores', input)).toEqual(input);
    });

    it('cleans duplicate, invalid and unknown options without mutating the caller', () => {
        const original = 'kind=posts&kind=news&view=list&unknown=yes&gclid=source';
        const input = new URLSearchParams(original);
        expect(normalizeListQueryParams('/my-favorites', input).toString()).toBe('kind=posts&view=list&gclid=source');
        expect(input.toString()).toBe(original);
        expect(Object.fromEntries(normalizeListQueryParams('/waiting', new URLSearchParams('status=INVALID&sort=distance&page=100001'))))
            .toEqual({ view: 'cards', status: 'all', sort: 'recommended', page: '1' });
        expect(Object.fromEntries(normalizeListQueryParams('/benefits', new URLSearchParams('newsType=INVALID&period=EXPIRED&page=0'))))
            .toEqual({ newsType: 'all', period: 'ONGOING', page: '1' });
    });

    it.each(['/stores', '/my-stores', '/my-favorites', '/waiting', '/my-reservations'])('keeps both peer view choices on %s', path => {
        for (const view of ['cards', 'list']) {
            expect(normalizeListQueryParams(path, new URLSearchParams({ view })).get('view')).toBe(view);
        }
    });

    it('uses only the active reservation tab defaults', () => {
        expect(Object.fromEntries(normalizeListQueryParams('/my-reservations', new URLSearchParams('tab=waiting'))))
            .toEqual({ tab: 'waiting', view: 'list', waitingStatus: 'all', waitingSort: 'recent', waitingPage: '1' });
    });

    it('preserves the reservation server page across view normalization without mixing the waiting page', () => {
        const normalized = normalizeListQueryParams('/my-reservations', new URLSearchParams('page=3&waitingPage=2&view=cards&status=CONFIRMED'));
        expect(normalized.get('page')).toBe('3');
        expect(normalized.get('waitingPage')).toBe('2');
        expect(normalized.get('status')).toBe('CONFIRMED');
        expect(normalizeListQueryParams('/my-reservations', new URLSearchParams('page=0')).has('page')).toBe(false);
    });

    it('leaves authentication, payment, message-target and workspace URLs to their own owners', () => {
        for (const path of ['/oauth2/callback', '/payment/result', '/messages', '/business', '/admin']) {
            const query = 'storeId=14&tab=ads&paymentId=local-proof&view=cards';
            expect(clean(path, query)).toBe(query);
        }
    });
});
