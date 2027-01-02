type PreviewBrowser = {
    userAgent?: string;
    userAgentData?: { platform?: string; mobile?: boolean };
};

// 시연용 외형만 고르므로 제조사·모델명이나 추가 권한을 요청하지 않아요.
export function isAndroidPhone(browser: PreviewBrowser = globalThis.navigator): boolean {
    const hints = browser?.userAgentData;
    const ua = browser?.userAgent || '';
    const android = hints?.platform ? /^Android$/i.test(hints.platform) : /\bAndroid\b/i.test(ua);
    return android && (hints?.mobile ?? /\bMobile\b/i.test(ua));
}
