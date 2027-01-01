export function photoFixture() {
    const data = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    return new File([Uint8Array.from(data, c => c.charCodeAt(0))], 'profile.png', { type: 'image/png' });
}
