import { describe, expect, it } from 'vitest';
import { normalizeListQueryParams } from '../listQueryParams';

const clean = (pathname, search) => normalizeListQueryParams(pathname, new URLSearchParams(search)).toString();

describe('list URL conventions', () => {
    it('화면에 등록한 필터와 유입 정보만 순서대로 유지해요', () => {
        const source = 'utm_source=one&constructor=1&keyword=first&unknown=x&__proto__=2'
            + '&period=ALL&keyword=second&toString=3&utm_source=two';
        const result = normalizeListQueryParams('/benefits', new URLSearchParams(source));
        expect(result.toString()).toBe(clean('/benefits', 'keyword=first&period=ALL') + '&utm_source=one&utm_source=two');
        expect(result.getAll('keyword')).toEqual(['first']);
        expect(result.has('constructor')).toBe(false);
        expect(result.has('__proto__')).toBe(false);
    });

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

    it('preserves the search and district but drops coordinates from shared links', () => {
        const input = new URLSearchParams({ view: 'cards', keyword: '공방', region: '서울특별시 종로구', domain: 'OTHER',
            sort: 'distance', lat: '37.57', lng: '126.98', page: '2', utm_source: 'link' });
        const cleaned = normalizeListQueryParams('/stores', input);
        input.delete('lat');
        input.delete('lng');
        input.set('sort', 'rating');
        expect(cleaned).toEqual(input);
    });

    it.each([
        ['/stores', 'sort=distance&lat=37.321&lng=126.813&region=all', 'page=1&domain=all&view=cards&region=all&lng=126.813&lat=37.321&sort=distance'],
        ['/waiting', 'keyword=coffee&region=all', 'region=all&view=cards&sort=recommended&page=1&keyword=coffee&status=all'],
        ['/benefits', 'period=ALL&newsType=EVENT&keyword=offer', 'keyword=offer&page=1&newsType=EVENT&period=all'],
        ['/feed', 'region=all&view=all', 'page=1&view=all&region=all'],
    ])('serializes the same discovery choices once in a stable order on %s', (path, link, selection) => {
        const expected = clean(path, link);
        expect(clean(path, selection)).toBe(expected);
        expect(clean(path, expected)).toBe(expected);
        expect(clean(path, 'utm_source=first&' + selection + '&utm_source=second&gclid=a'))
            .toBe(expected + '&utm_source=first&utm_source=second&gclid=a');
    });

    it.each([
        ['/my-stores', 'view=list&tab=spaces&domain=OTHER', 'domain=OTHER&sort=recent&tab=spaces&view=list'],
        ['/my-favorites', 'view=list&kind=news', 'kind=news&view=list'],
        ['/my-reservations', 'page=2&status=CONFIRMED', 'tab=reservation&view=list&sort=recent&status=CONFIRMED&page=2'],
        ['/my-reservations', 'waitingPage=3&tab=waiting', 'tab=waiting&waitingPage=3&view=list'],
        ['/profile', 'view=list&tab=favorites&kind=posts', 'tab=favorites&kind=posts&view=list'],
        ['/profile/someone', 'page=3&tab=stores&view=list', 'view=list&tab=stores&page=3'],
        ['/feed/notifications', 'page=2&view=unread', 'view=unread&page=2'],
    ])('keeps list order stable through direct links and filter changes on %s', (path, first, second) => {
        const expected = clean(path, first);
        expect(clean(path, second)).toBe(expected);
        expect(clean(path, expected)).toBe(expected);
        expect(clean(path, 'utm_source=a&' + second + '&utm_source=b')).toBe(expected + '&utm_source=a&utm_source=b');
    });

    it('allows a single valid reservation notification only on the reservation tab', () => {
        const notification = input => normalizeListQueryParams('/my-reservations', new URLSearchParams(input)).get('notification');
        expect(notification('notification=12')).toBe('12');
        for (const query of ['tab=waiting&notification=12', 'notification=0', 'notification=01', 'notification=9007199254740992',
            'notification=12&notification=13', 'notification=12&reservationId=7', 'notification=12&entryId=7']) {
            expect(notification(query)).toBeNull();
        }
    });

    it('rejects page numbers that overflow the server offset', () => {
        expect(clean('/stores', 'page=2147483647')).toBe(clean('/stores', 'page=1'));
        expect(clean('/my-reservations', 'page=2147483647')).toBe(clean('/my-reservations', ''));
    });

    it('removes unused coordinates and mirrors the server sort for incomplete distance links', () => {
        for (const query of ['sort=distance&lat=37', 'sort=distance&lat=+&lng=127', 'sort=distance&lat=99&lng=0',
            'sort=distance&lat=0x25&lng=127']) {
            expect(clean('/stores', query)).toBe(clean('/stores', 'sort=rating'));
        }
        expect(clean('/stores', 'sort=reviewCount&lat=37&lng=128')).toBe(clean('/stores', 'sort=reviewCount'));
        expect(clean('/stores', 'sort=distance&lat=37.321234&lng=126.812876'))
            .toBe(clean('/stores', 'sort=distance&lat=37.321&lng=126.813'));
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
