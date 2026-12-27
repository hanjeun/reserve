// Liquid Glass v3.1 원본 240f035e2157ef829b8855ea11abe10dda4d57c6
import { GlassSelect } from '../../vendor/liquid-glass/v3.1/glass-select';
import { sharedGlassControls } from '../common/sharedGlassControls';

async function loadSwitch(signal) {
    const [{ Switch }, runtime] = await Promise.all([
        import('../../vendor/liquid-glass/v3.1/controls/Switch'),
        import('../../vendor/liquid-glass/v3.1/controls/glass/runtime'),
    ]);
    if (signal.aborted) return null;
    await runtime.getGlassRuntime();
    return { Switch, loadSwitch: null };
}

export async function loadMyPageGlassControls() {
    const shared = await sharedGlassControls();
    if (!shared) return null;
    return { ...shared, Select: GlassSelect, loadSwitch };
}
