import { describe, expect, it, vi } from 'vitest';
import {
    MAX_IMAGE_REQUEST_BYTES,
    imageFileError,
    profilePhotoPreviewUrl,
    uploadListBytes,
} from '../imageUploadPolicy';

describe('image upload policy', () => {
    it('previews only an allowed photo as a nameless blob and leaves the upload intact', async () => {
        const createObjectURL = vi.fn(() => 'blob:photo');
        const file = new File(['photo'], 'window-seat.jpg', { type: 'image/jpeg' });
        vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; });
        try {
            expect(profilePhotoPreviewUrl(new File(['x'], 'x.png', { type: 'text/html' }))).toBeUndefined();
            expect(profilePhotoPreviewUrl(file)).toBe('blob:photo');
            expect(createObjectURL).toHaveBeenCalledTimes(1);
            const [blob] = createObjectURL.mock.calls[0];
            expect(blob).not.toHaveProperty('name');
            expect(blob.type).toBe('image/jpeg');
            expect(await blob.text()).toBe('photo');
            expect(file.name).toBe('window-seat.jpg');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('accepts only the formats the server can verify', () => {
        expect(imageFileError({ name: 'photo.webp', type: 'image/webp', size: 20 })).toBeNull();
        expect(imageFileError({ name: 'photo.avif', type: 'image/avif', size: 20 })).toContain('JPG');
        expect(imageFileError({ name: 'photo.exe', type: 'image/png', size: 20 })).toContain('JPG');
        expect(imageFileError({ name: 'photo.png', type: 'application/octet-stream', size: 20 })).toContain('JPG');
    });

    it('enforces the shared request budget across a list', () => {
        const list = [
            { originFileObj: { size: MAX_IMAGE_REQUEST_BYTES - 1 } },
            { originFileObj: { size: 2 } },
        ];
        expect(uploadListBytes(list)).toBe(MAX_IMAGE_REQUEST_BYTES + 1);
        expect(imageFileError({ name: 'large.png', type: 'image/png', size: MAX_IMAGE_REQUEST_BYTES + 1 }))
            .toContain('8MB');
    });
});
