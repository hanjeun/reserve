import { fileURLToPath } from 'node:url';

/** @returns {import('vite').Plugin} */
export function sharedGlassStyles() {
    // Vite 설정에서만 파일 경로를 계산해요. 브라우저용 테스트 모듈의 URL은 HTTP일 수 있어요.
    const globalStyleEntry = fileURLToPath(new URL('../src/index.css', import.meta.url)).replaceAll('\\', '/');
    return {
        name: 'reserve-shared-glass-styles',
        enforce: 'pre',
        transform(code, id) {
            if (id !== globalStyleEntry) return null;
            return code.replace(/^@import '\.\/styles\/global\/liquid-glass-beta\.css';\r?\n?/gm, '');
        },
    };
}

// 고정된 v3.1 소스는 보존하고 개발 서버가 전달하는 모듈에만 적용한다.
export function liquidGlassPreview() {
    const link = ['gl.linkProgram(program)', 'gl.linkProgram(program)\n    await waitForGlassProgram(gl, program)'];
    const engineHooks = [
        ['function createEngine(): GlassEngine | null {', 'async function createEngine(): Promise<GlassEngine | null> {'],
        link,
        // 공통 화면과 설정이 동시에 열려도 초기화는 한 번만 하고 기존 렌즈의 동기 조회는 보존한다.
        ['export function getGlassEngine(): GlassEngine | null {', `let preparing: Promise<GlassEngine | null> | undefined
export function getGlassEngine(): GlassEngine | null
export function getGlassEngine(wait: true): Promise<GlassEngine | null>
export function getGlassEngine(wait = false) {`],
        ['if (engine === undefined) engine = createEngine()\n  return engine', `if (engine === undefined) {
    preparing ??= createEngine().catch(() => null).then(value => {
      preparing = undefined
      engine = value
      return value
    })
  }
  return wait ? preparing ?? Promise.resolve(engine ?? null) : engine ?? null`],
        ['const dpr = Math.min(window.devicePixelRatio || 1, 2)', 'const dpr = glassPixelRatio(v.canvas, m.width, m.height)'],
        ['const mix = m.cursorLight ? pointer.mix : 0', 'const mix = m.cursorLight ? pointer.mix * cursorLightWeight(dx, dy, m.hx, m.hy) : 0'],
        ['let regroup = meltsChanged', 'const relights = relight ? collectRelights(views, pointer, beam) : null\n    let regroup = meltsChanged'],
        ['v.dirty || again || relight)', 'v.dirty || again || relights?.has(v.canvas))'],
        ['if (!raf && !dead) raf = requestAnimationFrame(frame)', 'if (!raf && !dead && (views.size || drivers.size)) raf = requestAnimationFrame(frame)'],
        // 가까워진 면끼리만 DOM의 부모·자식 관계를 확인한다.
        ['if (b === a || a.host.contains(b.host) || b.host.contains(a.host)) continue', 'if (b === a) continue'],
        ['if (k > 0.05) found.push', 'if (k > 0.05 && !a.host.contains(b.host) && !b.host.contains(a.host)) found.push'],
    ];
    const runtimeHooks = [
        ['function setUp() {', 'async function setUp() {'],
        link,
        ['  alive = setUp()\n\n', "  alive = await setUp()\n  if (!alive) throw new Error('Glass switch unavailable')\n\n"],
        ['    alive = setUp()\n    wake()', `    void setUp().then(ready => {
      alive = ready
      if (alive) wake()
    }, () => { alive = false })`],
    ];
    const layerHooks = [
        // 다시 보일 때 기존 IntersectionObserver가 새 그림을 요청한다.
        ['const onScroll = (e: Event) => {', 'const onScroll = (e: Event) => {\n      if (!view.visible) { page.stale = true; return }'],
    ];
    const selectHooks = [
        ['useGlassPopup({ matchWidth: true, tempo })', "useGlassPopup({ matchWidth: true, tempo, opening: 'grow' })"],
        ['<SelectValue />', '<SelectValue>{({ value, label }) => options.find(option => option.value === value)?.label ?? (label || placeholder)}</SelectValue>'],
    ];
    // 열린 뒤 방향이 뒤집혀도 포커스와 스크롤은 유지하고 같은 스프링으로 새 쪽을 펼친다.
    const popupHooks = [
        ['if (isOpen()) view.visible = true', `if (isOpen()) {
        view.visible = true
        if (grows && open.x >= 0.98 && records.some(r => r.attributeName === 'data-side' && r.oldValue &&
            el.dataset.side && r.oldValue !== el.dataset.side)) {
          open.x = 0
          open.v = 0
          pushed = false
          stepItems(0, 0, true)
        }
      }`],
    ];
    // 현재 DOM 이미지가 이미 캔버스에서 읽히면 사용한다. 그 외에는 로컬 주소만 복사한다.
    const snapshotHooks = [
        ['function imageCopy(src: string) {', 'function imageCopy(src: string) {\n  if (!isSameOrigin(src)) return null'],
        ["    if (!isSameOrigin(src)) image.crossOrigin = 'anonymous'\n", ''],
        ['function isLoaded(image: HTMLImageElement, onStale?: () => void) {',
            'function isLoaded(image: HTMLImageElement | null, onStale?: () => void): image is HTMLImageElement {\n  if (!image) return false'],
    ];
    const sourceRoot = '/vendor/liquid-glass/v3.1/';
    const integrations = new Map([
        ['engine.ts', engineHooks],
        ['controls/glass/runtime.ts', runtimeHooks],
        ['glass-layer.tsx', layerHooks],
        ['glass-select.tsx', selectHooks],
        ['glass-popup.tsx', popupHooks],
        ['dom-snapshot.ts', snapshotHooks],
    ]);
    return {
        name: 'reserve-local-glass-rendering',
        enforce: 'pre',
        apply: 'serve',
        transform(source, id) {
            const start = id.indexOf(sourceRoot);
            if (start < 0) return;
            const hooks = integrations.get(id.slice(start + sourceRoot.length).split('?')[0]);
            if (!hooks) return;
            source = source.replaceAll('\r\n', '\n');
            for (const [before, after] of hooks) {
                if (!source.includes(before) || source.indexOf(before) !== source.lastIndexOf(before)) {
                    this.error('Liquid Glass preview integration does not match the pinned source.');
                }
                source = source.replace(before, after);
            }
            if (hooks === engineHooks || hooks === runtimeHooks) {
                source = "import { waitForGlassProgram } from '/src/components/common/glassProgram.js';\n" + source;
            }
            return hooks === engineHooks ? "import { collectRelights, cursorLightWeight, glassPixelRatio } from '../previewLighting.js';\n" + source : source;
        },
    };
}
