// 공개 빌드에 넣을 수단이 서버에서 검증할 LIVE 채널과 일치해야 해요.
const env = process.env;
const card = env.VITE_PORTONE_TOSS_CHANNEL_KEY || '';
const direct = {
    KAKAOPAY: env.VITE_PORTONE_CHANNEL_KEY,
    NAVERPAY: env.VITE_PORTONE_NAVERPAY_CHANNEL_KEY,
    TOSSPAY: env.VITE_PORTONE_TOSSPAY_CHANNEL_KEY,
};
const tests = [env.VITE_PORTONE_KCP_TEST_CHANNEL_KEY, env.VITE_PORTONE_NAVERPAY_TEST_CHANNEL_KEY]
    .filter(Boolean).map(key => key.toLowerCase());
const live = env.PORTONE_LIVE_CHECKOUT_METHODS || '';
const channels = [card, ...Object.values(direct)].filter(Boolean);
const keyFormat = /^channel-key-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
if (new Set(channels).size !== channels.length || channels.some(key => !keyFormat.test(key) || tests.includes(key))) {
    throw new Error('Invalid, shared or test checkout channel');
}
const providers = (env.VITE_PORTONE_TOSS_EASY_PAY_PROVIDERS || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const wallets = new Set(['KAKAOPAY', 'NAVERPAY', 'TOSSPAY', 'SAMSUNGPAY', 'APPLEPAY']);
if (providers.some(brand => !card || !wallets.has(brand)) || /[\r\n]/.test(env.VITE_PORTONE_TOSS_EASY_PAY_PROVIDERS || '')) {
    throw new Error('Invalid Toss Payments wallet configuration');
}
const required = new Set();
if (card) required.add('CARD=' + card);
for (const brand of wallets) {
    const key = direct[brand] || (providers.includes(brand) && card);
    if (key) required.add(brand + '=' + key);
}
// 기존 카카오 단독 구성은 실연동으로 전환하기 전까지 그대로 빌드해요.
if (live || card || direct.NAVERPAY || direct.TOSSPAY) {
    const configured = live.split(',');
    if (required.size !== configured.length || !configured.every(pair => required.delete(pair))) {
        throw new Error('Frontend checkout methods do not match verified server channels');
    }
}
