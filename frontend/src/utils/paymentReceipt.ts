export function paymentReceiptHref(value: unknown) {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

export function isKakaoTestReceipt(value: unknown) {
    const href = paymentReceiptHref(value);
    if (!href) return false;
    const url = new URL(href);
    return url.origin === 'https://mockup-pg-web.kakao.com' && url.pathname.startsWith('/v1/confirmation/');
}
