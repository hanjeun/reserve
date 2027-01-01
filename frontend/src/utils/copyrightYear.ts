const seoulYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric' });

export function copyrightYear() {
    return seoulYear.format(Date.now());
}

// 한국의 새해 자정까지 남은 시간이 브라우저 타이머 한도를 넘으면 나눠서 기다려요.
export function watchCopyrightYear(update: (year: string) => void) {
    let timer: number;
    const refresh = () => {
        window.clearTimeout(timer);
        const year = copyrightYear();
        update(year);
        const next = Date.parse(`${Number(year) + 1}-01-01T00:00:00+09:00`);
        timer = window.setTimeout(refresh, Math.min(2_147_483_647, next - Date.now()));
    };
    const onVisibility = () => {
        if (!document.hidden) refresh();
    };
    refresh();
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
        window.clearTimeout(timer);
        window.removeEventListener('pageshow', refresh);
        document.removeEventListener('visibilitychange', onVisibility);
    };
}
