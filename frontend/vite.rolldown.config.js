function vendor(id) {
    const path = id.replaceAll('\\', '/');
    // Replay는 기본 오류 수집 SDK와 분리해 첫 화면 뒤에 로드해요.
    if (/\/node_modules\/@sentry\/(?!replay\/)/.test(path) || path.includes('/node_modules/web-vitals/')) return 'vendor-sentry';
    if (path.includes('commonjsHelpers.js')
        || /\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|axios|@tanstack\/react-query|@tanstack\/query-core|zustand)\//.test(path)) return 'vendor-runtime';
}

export const codeSplitting = {
    includeDependenciesRecursively: false,
    // 첫 화면에 필요한 모듈만 묶고 화면 전용 코드는 지연 로드해요.
    groups: [
        { name: 'vendor-runtime', test: id => vendor(id) === 'vendor-runtime' },
        { name: 'vendor-sentry', test: id => vendor(id) === 'vendor-sentry' },
        { name: 'vendor-initial', tags: ['$initial'], test: /[/\\]node_modules[/\\]/ },
        { name: 'app-initial', tags: ['$initial'] },
    ],
};
