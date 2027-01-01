import { beforeEach, expect, it, vi } from 'vitest';
import { crc32 } from 'node:zlib';
import api from '../api/axios';
import { advanceSession } from '../api/sessionScope';
import { publicPhoto } from '../utils/publicPhoto';
import { photoFixture } from './fixtures/publicPhoto';
import storeService from './storeService';
import adService from './adService';
import chatService from './chatService';
import memberService from './memberService';
import feedService from './feedService';
import reviewService from './reviewService';
import storeNewsService from './storeNewsService';

vi.mock('../api/axios', () => ({ default: { post: vi.fn(), put: vi.fn(), patch: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const photo = (parts, type = 'jpeg') => new File(parts, 'test.' + type, { type: 'image/' + type });
const seq = (...ns) => Uint8Array.from(ns);
const privateTag = 'GPS-PRIVATE';
function jpeg(direction) {
    return photo([seq(255, 216, 255, 225, 0, 34), 'Exif\0\0',
        seq(73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, direction, 0, 0, 0, 0, 0, 0, 0),
        seq(255, 225, 0, 13), privateTag, seq(255, 218, 0, 2, 3, 255, 0, 1, 255, 208, 33),
        seq(255, 254, 0, 13), privateTag, seq(255, 217)]);
}
const form = (key, ...files) => {
    const data = new FormData();
    data.append('storeName', '매장');
    for (const file of files) data.append(key, file);
    return data;
};

it.each([1, 2, 3, 4, 5, 6, 7, 8])('removes private segments without recoding JPEG scans at orientation %i', async direction => {
    const original = jpeg(direction);
    const result = await publicPhoto(original);
    const clean = await bytes(result);
    expect(await result.text()).not.toContain(privateTag);
    expect(await original.text()).toContain(privateTag);
    expect(clean.slice(-13)).toEqual(seq(255, 218, 0, 2, 3, 255, 0, 1, 255, 208, 33, 255, 217));
    expect(clean.length).toBe(direction === 1 ? 15 : 51);
    if (direction !== 1) expect(clean[31]).toBe(direction);
    expect(await publicPhoto(result)).toBe(result);
});

it('checks and replaces the PNG orientation checksum before upload', async () => {
    const png = await bytes(photoFixture());
    const tag = (await bytes(jpeg(6))).slice(12, 38);
    const chunk = seq(101, 88, 73, 102, ...tag, ...new TextEncoder().encode(privateTag));
    const checksum = new DataView(new ArrayBuffer(4));
    checksum.setUint32(0, crc32(chunk));
    const input = () => photo([png.slice(0, 33), seq(0, 0, 0, chunk.length - 4), chunk, checksum.buffer, png.slice(33)], 'png');
    const result = await publicPhoto(input());
    const image = await bytes(result);
    expect(image[60]).toBe(6);
    expect(new DataView(image.buffer).getUint32(67)).toBe(crc32(image.slice(37, 67)));
    expect(await result.text()).not.toContain(privateTag);
    checksum.setUint32(0, 0);
    await expect(memberService.uploadProfileImage(3, input())).rejects.toThrow('위치 정보');
    expect(api.post).not.toHaveBeenCalled();
});

it('strips metadata after the end of a JPEG and rejects duplicate orientation segments before upload', async () => {
    const image = await bytes(jpeg(6));
    const trailing = await publicPhoto(photo([image, privateTag]));
    expect(await bytes(trailing)).toEqual(await bytes(await publicPhoto(jpeg(6))));
    const second = (await bytes(jpeg(3))).slice(2, 38);
    const ambiguous = photo([image.slice(0, 38), second, image.slice(38)]);
    await expect(storeService.createStore(form('mainImage', ambiguous))).rejects.toThrow('위치 정보');
    expect(api.post).not.toHaveBeenCalled();
});

it('retains PNG pixels, GIF loop and WebP frames without comments or XMP', async () => {
    const png = await bytes(photoFixture());
    const withText = photo([png.slice(0, 33), seq(0, 0, 0, 11), 'tEXt', privateTag, seq(0, 0, 0, 0), png.slice(33)], 'png');
    expect(await bytes(await publicPhoto(withText))).toEqual(png);
    const gif = ['GIF89a', seq(1, 0, 1, 0, 0, 0, 0, 33, 255, 11), 'NETSCAPE2.0', seq(3, 1, 0, 0, 0)];
    const frame = seq(44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59);
    const withComment = photo([...gif, seq(33, 254, 11), privateTag, seq(0), frame], 'gif');
    expect(await bytes(await publicPhoto(withComment))).toEqual(await bytes(photo([...gif, frame], 'gif')));
    const webp = (size, flags) => ['RIFF', seq(size, 0, 0, 0), 'WEBPVP8X', seq(10, 0, 0, 0, flags), new Uint8Array(9),
        'ANIM', seq(6, 0, 0, 0), new Uint8Array(6), 'ANMF', seq(26, 0, 0, 0), new Uint8Array(16), 'VP8L', seq(2, 0, 0, 0, 47, 0)];
    const withXmp = photo([...webp(90, 6), 'XMP ', seq(11, 0, 0, 0), privateTag, seq(0)], 'webp');
    expect(await bytes(await publicPhoto(withXmp))).toEqual(await bytes(photo(webp(70, 2), 'webp')));
});

it('keeps the field order and sends only clean files without mutating the draft', async () => {
    const input = form('detailImages', jpeg(6), photoFixture());
    await storeService.updateStore(3, input);
    const sent = api.put.mock.calls[0][1];
    expect([...sent.keys()]).toEqual(['storeName', 'detailImages', 'detailImages']);
    expect(await sent.get('detailImages').text()).not.toContain(privateTag);
    expect(await input.get('detailImages').text()).toContain(privateTag);
    expect(sent.getAll('detailImages')[1]).toBe(input.getAll('detailImages')[1]);
});

it.each([
    file => adService.createAd(form('images', photoFixture(), file)),
    file => adService.updateAd(3, form('images', file)),
    file => storeService.createStore(form('mainImage', file)),
    file => storeService.updateStore(2, form('detailImages', photoFixture(), file)),
    file => feedService.uploadProfileAvatar(file),
    file => feedService.saveProfile({}, file),
    file => feedService.upload(file),
    file => reviewService.createReview({}, [file]),
    file => reviewService.updateReview(3, {}, [file]),
    file => storeNewsService.upload(file),
    file => chatService.uploadSupportAvatar(file),
    file => memberService.uploadProfileImage(3, file),
])('rejects an unsafe file before sending any part of the submission %#', async send => {
    await expect(send(jpeg(9))).rejects.toThrow('위치 정보');
    for (const method of [api.put, api.post, api.patch]) expect(method).not.toHaveBeenCalled();
});

it('does not send a photo from a previous login after the local check', async () => {
    const upload = feedService.uploadProfileAvatar(photoFixture());
    advanceSession();
    await expect(upload).rejects.toMatchObject({ isStaleSession: true });
    expect(api.put).not.toHaveBeenCalled();
});
