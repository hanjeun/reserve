import { beforeEach, expect, it, vi } from 'vitest';
import api from '../api/axios';
import feedService from './feedService';
import reviewService from './reviewService';
import storeNewsService from './storeNewsService';
import { photoFixture } from './fixtures/publicPhoto';

vi.mock('../api/axios', () => ({ default: { put: vi.fn(), delete: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

function readJson(part) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(JSON.parse(reader.result));
        reader.readAsText(part);
    });
}

it('keeps the version in review and profile multipart bodies with their own files', async () => {
    const file = photoFixture();
    const review = { rating: 4, title: '후기', content: '방문했어요.', expectedVersion: 'a'.repeat(64) };
    const profile = { nickname: '새 이름', visibility: 'MEMBERS', expectedVersion: 'b'.repeat(64) };
    await reviewService.updateReview(3, review, [file], [12]);
    await feedService.saveProfile(profile, file);
    const [[reviewPath, reviewForm], [profilePath, profileForm]] = api.put.mock.calls;
    expect(reviewPath).toBe('/api/reviews/3');
    expect(await readJson(reviewForm.get('review'))).toEqual(review);
    expect(await readJson(reviewForm.get('removedPhotoIds'))).toEqual([12]);
    expect(reviewForm.get('photos').name).toBe(file.name);
    expect(profilePath).toBe('/api/feed/me/profile');
    expect(await readJson(profileForm.get('profile'))).toEqual(profile);
    expect(profileForm.get('image').name).toBe(file.name);
});

it('distinguishes initial published and draft revisions and keeps legacy review calls', async () => {
    await storeNewsService.remove(17, undefined, 0);
    await storeNewsService.remove(19, 0);
    await reviewService.deleteReview(23);
    expect(api.delete.mock.calls).toEqual([
        ['/api/store-news/17', { params: { expectedRevision: 0 } }],
        ['/api/store-news/19', { params: { draftRevision: 0 } }],
        ['/api/reviews/23'],
    ]);
});
