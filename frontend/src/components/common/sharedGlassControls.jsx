import { getGlassEngine } from '../../vendor/liquid-glass/v3.1/engine';
import { GlassLens } from '../../vendor/liquid-glass/v3.1/glass-lens';
import { TabLabel } from '../member/myPageGlassSurfaces';

export async function sharedGlassControls() {
    // 개발 서버에서만 첫 셰이더 준비를 기다리고, 렌즈는 준비된 엔진을 동기로 읽는다.
    const engine = await getGlassEngine(true);
    return engine ? { ChoiceLens: GlassLens, TabLabel } : null;
}
