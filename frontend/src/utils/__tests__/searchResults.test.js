import { describe, expect, it } from 'vitest';
import { isSearchResultPath, normalizeSearchResponse, parseSearchMessageTarget, positiveSearchId } from '../searchResults';

import { storeCoverUrl } from '../storeImages';

const publicId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const store = { id: 12, type: 'STORE', title: '공개 가게', description: '안산', path: '/store/' + publicId };
const group = (key = 'stores', items = [{ ...store, publicId }]) => ({ key, items, error: null, hasMore: false });

describe('unified search navigation boundary', () => {
    it.each(['12', publicId])('같은 가게의 %s 사진만 검색과 축소본에 사용해요', folder => {
        const thumbnail = 'https://cdn.reserve.it.kr/users/3/stores/' + folder + '/thumbnails/' + publicId + '.cover-v2.jpg';
        const find = thumbnailUrl => normalizeSearchResponse({
            keyword: '카페', groups: [group('stores', [{ ...store, publicId, thumbnailUrl }])],
        }, '카페', ['stores']).groups[0].items[0].thumbnailUrl;
        expect(find(thumbnail)).toBe(thumbnail);
        expect(storeCoverUrl(find(thumbnail), 'compact')).toBe(thumbnail + '.512');
        expect(storeCoverUrl(find(thumbnail), 'card')).toBe(thumbnail + '.768');
        expect(find(thumbnail + '?private=1')).toBeUndefined();
        expect(find(thumbnail.replace('/stores/' + folder, '/stores/ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee'))).toBeUndefined();
        expect(find(thumbnail.replace('/stores/' + folder, '/businesses'))).toBeUndefined();
    });

    it('allows only the UUID address belonging to the returned public ID', () => {
        const item = { ...store, publicId, path: '/store/' + publicId };
        expect(isSearchResultPath('stores', item)).toBe(true);
        expect(isSearchResultPath('stores', { ...item, publicId: undefined })).toBe(false);
        expect(isSearchResultPath('stores', { ...item, path: '/store/ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' })).toBe(false);
        expect(isSearchResultPath('stores', { ...item, path: item.path + '/edit' })).toBe(false);
        expect(normalizeSearchResponse({ keyword: '카페', groups: [group('stores', [item])] }, '카페', ['stores'])
            .groups[0].items[0].path).toBe(item.path);
    });
    it.each(['https://example.test/store/12', '//example.test/store/12', '/store/13', '/store/12?redirect=https://example.test', '/admin?tab=members', '/store/012', '/store/12#other'])('rejects unexpected or mismatched store destination %s', path => {
        expect(isSearchResultPath('stores', { ...store, publicId, path })).toBe(false);
    });
    it.each([['benefits', 'BENEFIT', '/benefits/'], ['feed', 'FEED', '/feed/posts/']])(
        'requires the returned public UUID in the exact %s destination', (key, type, prefix) => {
            expect(isSearchResultPath(key, { ...store, type, publicId, path: prefix + publicId })).toBe(true);
            expect(isSearchResultPath(key, { ...store, type, publicId, path: prefix + '12' })).toBe(false);
            expect(isSearchResultPath(key, { ...store, type, publicId: undefined, path: prefix + publicId })).toBe(false);
        },
    );
    it.each([['reservations', 'RESERVATION', '/my-reservations?reservationId=12'], ['waiting', 'WAITING', '/my-reservations?tab=waiting&entryId=12']])('accepts only the exact %s destination', (key, type, path) => {
        expect(isSearchResultPath(key, { ...store, type, path })).toBe(true);
        expect(isSearchResultPath(key, { ...store, id: 13, type, path })).toBe(false);
    });
    it('allows only the current messenger target variants and gates owner routes', () => {
        const message = path => ({ ...store, type: 'MESSAGE', path });
        expect(isSearchResultPath('messages', message('/messages?kind=support'))).toBe(true);
        expect(isSearchResultPath('messages', message('/messages?storeId=9'))).toBe(true);
        expect(isSearchResultPath('messages', message('/messages?ownerRoomId=9'), 'USER')).toBe(false);
        expect(isSearchResultPath('messages', message('/messages?ownerRoomId=9'), 'BUSINESS')).toBe(true);
        expect(isSearchResultPath('messages', message('/messages?storeId=9&ownerRoomId=8'), 'ADMIN')).toBe(false);
        expect(isSearchResultPath('messages', message('/messages?roomId=9'), 'ADMIN')).toBe(false);
    });
    it('preserves a valid group alongside malformed, missing or failed groups', () => {
        const result = normalizeSearchResponse({ keyword: '카페', groups: [group(), group('benefits', [{ ...store, type: 'BENEFIT', path: '/admin' }])] }, '카페', ['stores', 'benefits', 'feed']);
        expect(result.groups[0].items).toEqual([store]);
        expect(result.groups[1]).toMatchObject({ items: [], error: { status: 503 } });
        expect(result.groups[2]).toMatchObject({ items: [], error: { status: 503 } });
        const failed = normalizeSearchResponse({ keyword: '카페', groups: [{ ...group(), items: [], error: { status: 503, message: 'internal secret' } }] }, '카페', ['stores']);
        expect(failed.groups[0].error).toEqual({ status: 503 });
    });
    it('accepts only the matching public thumbnail while keeping the result if the optional image is unusable', () => {
        const root = 'https://cdn.reserve.it.kr/users/7/stores/12';
        const thumbnailUrl = root + '/thumbnails/main.webp';
        const normalize = (value, squareListImage) => normalizeSearchResponse({ keyword: '카페', groups: [
            group('stores', [{ ...store, publicId, thumbnailUrl: value, squareListImage }]),
        ] }, '카페', ['stores']).groups[0].items[0];
        expect(normalize(thumbnailUrl)).toEqual({ ...store, thumbnailUrl });
        expect(normalize(thumbnailUrl, true)).toEqual({ ...store, thumbnailUrl, squareListImage: true });
        expect(normalize(thumbnailUrl, 'true')).toEqual({ ...store, thumbnailUrl });
        const localThumbnail = thumbnailUrl.replace('/users/', '/local/users/');
        expect(normalize(localThumbnail)).toEqual({ ...store, thumbnailUrl: localThumbnail });
        for (const unsafe of [null, thumbnailUrl + '?signed=fixture', root + '/images/detail.webp',
            thumbnailUrl.replace('/12/', '/13/'), thumbnailUrl.replace('/users/', '/other/users/'),
            thumbnailUrl.replace('cdn.reserve.it.kr', 'cdn.example.test')]) {
            expect(normalize(unsafe)).toEqual(store);
        }
    });
    it('rejects mismatched keywords and response shapes instead of turning them into an empty search', () => {
        try {
            normalizeSearchResponse({ keyword: '다른 검색', groups: [] }, '카페', ['stores']);
            throw new Error('a mismatched response must fail');
        } catch (error) { expect(error.isInvalidSearchResponse).toBe(true); }
        expect(() => normalizeSearchResponse([], '카페', ['stores'])).toThrow();
        const result = normalizeSearchResponse({ keyword: '카페', groups: [group('stores', Array(6).fill(store))] }, '카페', ['stores']);
        expect(result.groups[0]).toMatchObject({ items: [], error: { status: 503 } });
    });
    it.each(['0', '-1', '01', '1.2', '1e2', '9007199254740992', '12/other'])('rejects noncanonical handoff ID %s', value => expect(positiveSearchId(value)).toBeNull());
    it('rejects ambiguous or unauthorized message URL targets', () => {
        expect(parseSearchMessageTarget(new URLSearchParams('storeId=7'), 'USER')).toEqual({ kind: 'store', storeId: 7 });
        expect(parseSearchMessageTarget(new URLSearchParams('kind=support'), 'USER')).toEqual({ kind: 'support' });
        expect(parseSearchMessageTarget(new URLSearchParams('ownerRoomId=7'), 'BUSINESS')).toEqual({ kind: 'owner', roomId: 7 });
        for (const query of ['ownerRoomId=7', 'storeId=7&kind=support', 'storeId=7&storeId=8', 'kind=admin']) {
            expect(parseSearchMessageTarget(new URLSearchParams(query), 'USER')).toBeNull();
        }
    });
});
