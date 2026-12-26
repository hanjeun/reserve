import type { Config } from '@react-router/dev/config';
import { guideGroups } from './paths';

// 공개 이용안내만 미리 렌더링해요. 개인화 경로와 SPA 폴백은 기존 앱이 맡아요.
export default {
    appDirectory: '.',
    buildDirectory: 'dist',
    ssr: false,
    prerender: guideGroups.map(group => `/guide/${group}`),
} satisfies Config;
