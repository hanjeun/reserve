import { expect } from '@playwright/test';

export async function dragPhotoToTrash(page, preview, remove, cancel = false) {
    await preview.scrollIntoViewIfNeeded();
    const box = await preview.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    const bin = page.locator('.reserve-photo-trash[data-open="true"] .reserve-photo-trash-target');
    try {
        await touch('touchStart', { x: box.x + box.width / 2, y: box.y + box.height / 2 });
        await expect(bin).toBeVisible();
        const target = await bin.boundingBox();
        await touch('touchMove', { x: target.x + target.width / 2, y: target.y + target.height / 2 });
        await expect(bin).toHaveAttribute('data-over', 'true');
        await expect(remove).toBeAttached();
        await touch(cancel ? 'touchCancel' : 'touchEnd');
        await expect(bin).toBeHidden();
        await expect(page.locator('.reserve-image-preview')).toBeHidden();
    } finally {
        await cdp.detach();
    }
}
