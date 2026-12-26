import { describe, expect, it, vi } from 'vitest';
import {
    MAX_IMAGE_REQUEST_BYTES,
    imageFileError,
    profilePhotoPreviewUrl,
    uploadListBytes,
} from '../imageUploadPolicy';

describe('image upload policy', () => {
    it('previews only an allowed photo as a nameless blob and leaves the upload intact', async () => {
        const preview = `blob:${window.location.origin}/photo`;
        const createObjectURL = vi.fn(() => preview);
        const revokeObjectURL = vi.fn();
        const file = new File(['photo'], 'window-seat.jpg', { type: 'image/jpeg' });
        vi.stubGlobal('URL', class extends URL {
            static createObjectURL = createObjectURL;
            static revokeObjectURL = revokeObjectURL;
        });
        try {
            expect(profilePhotoPreviewUrl(new File(['x'], 'x.png', { type: 'text/html' }))).toBeUndefined();
            expect(profilePhotoPreviewUrl(file)).toBe(preview);
            expect(createObjectURL).toHaveBeenCalledTimes(1);
            const [blob] = createObjectURL.mock.calls[0];
            expect(blob).not.toHaveProperty('name');
            expect(blob.type).toBe('image/jpeg');
            expect(await blob.text()).toBe('photo');
            expect(file.name).toBe('window-seat.jpg');
            expect(revokeObjectURL).not.toHaveBeenCalled();
            for (const invalid of ['blob:https://other.invalid/photo', preview + '/other', preview + '?x', 'data:text/html,x']) {
                createObjectURL.mockReturnValueOnce(invalid);
                expect(profilePhotoPreviewUrl(file)).toBeUndefined();
                expect(revokeObjectURL).toHaveBeenLastCalledWith(invalid);
            }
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
