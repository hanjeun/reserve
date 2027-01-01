import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { applyVendorPatches } from './apply-vendor-patches.mjs';

const frontendRoot = fileURLToPath(new URL('..', import.meta.url));
const patchFiles = ['@rc-component+tabs+1.13.0.patch', '@rc-component+util+1.13.0.patch', '@rc-component+image+1.10.0.patch',
    '@rc-component+tabs+2.0.0.patch', '@rc-component+util+1.14.1.patch', '@rc-component+notification+2.1.1.patch',
    'html5-qrcode+2.3.8.patch', '@rc-component+form+1.8.6.patch', '@react-router+dev+7.18.5.patch'];
const tabSource = (cjs, modern = false) => [
    cjs ? '  const overlayClassName = (0, _clsx.clsx)(popupClassName, {' : '  const overlayClassName = clsx(popupClassName, {',
    '    [`${dropdownPrefix}-rtl`]: rtl',
    '  });',
    `  const moreNode = mobile ? null : /*#__PURE__*/React.createElement(${cjs ? '_dropdown.default' : 'Dropdown'}, _extends({`,
    '    prefixCls: dropdownPrefix,', '    overlay: overlay,', `    ${modern ? 'open' : 'visible'}: tabs.length ? open : false,`,
].join('\n');
const delaySource = '    }\n  });\n  return [value, setDelayValue];\n';

function fixture(run, { externalTabs = false, modern = false } = {}) {
    const tempBase = fs.realpathSync(os.tmpdir());
    const root = fs.mkdtempSync(path.join(tempBase, 'reserve-vendor-patches-'));
    const write = (relative, source) => {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, source);
        return target;
    };
    try {
        const patches = patchFiles.map(name => {
            const source = fs.readFileSync(path.join(frontendRoot, 'patches', name), 'utf8').replace(/\r\n/g, '\n');
            write(`patches/${name}`, source);
            return source;
        });
        const tabsRoot = externalTabs ? 'external-tabs' : 'node_modules/@rc-component/tabs';
        write('node_modules/html5-qrcode/package.json', '{"version":"2.3.8"}');
        write(`${tabsRoot}/package.json`, JSON.stringify({ version: modern ? '2.0.0' : '1.13.0' }));
        write('node_modules/@rc-component/util/package.json', JSON.stringify({ version: modern ? '1.14.1' : '1.13.0' }));
        write('node_modules/@rc-component/image/package.json', JSON.stringify({ version: '1.10.0' }));
        write('node_modules/@rc-component/notification/package.json', JSON.stringify({ version: '2.1.1' }));
        write('node_modules/@rc-component/form/package.json', JSON.stringify({ version: '1.8.6' }));
        write('node_modules/@react-router/dev/package.json', JSON.stringify({ version: modern ? '7.18.8' : '7.18.5' }));
        const files = [
            write(`${tabsRoot}/es/TabNavList/OperationNode.js`, tabSource(false, modern)),
            write(`${tabsRoot}/lib/TabNavList/OperationNode.js`, tabSource(true, modern)),
            write('node_modules/@rc-component/util/es/hooks/useDelayState.js', (modern ? '  React.useEffect(() => cancelPending, [cancelPending]);\n' : '') + delaySource),
            write('node_modules/@rc-component/util/lib/hooks/useDelayState.js', (modern ? '  React.useEffect(() => cancelPending, [cancelPending]);\n' : '') + delaySource),
        ];
        for (const block of patches.slice(1).flatMap(source => source.split(/(?=^diff --git )/m))) {
            const lines = block.split('\n');
            const target = /^diff --git a\/(node_modules\/(?:@react-router\/dev\/dist\/cli\/index\.js|@rc-component\/(?:util\/(?:es|lib)\/Dom|(?:image|notification)\/(?:es|lib)(?:\/(?:hooks|NotificationList))?|form\/es)\/[A-Za-z]+\.js|html5-qrcode\/(?:esm|cjs|es2015)\/zxing-html5-qrcode-decoder\.js)) /.exec(lines[0])?.[1];
            if (!target) continue;
            const start = lines.findIndex(line => line.startsWith('@@ '));
            assert.ok(start > 0);
            const original = lines.slice(start + 1).filter(line => /^[ -]/.test(line)).map(line => line.slice(1)).join('\n');
            files.push(write(target, original));
        }
        if (externalTabs) fs.symlinkSync(path.join(root, tabsRoot), path.join(root, 'node_modules/@rc-component/tabs'), process.platform === 'win32' ? 'junction' : 'dir');
        return run({ root, files, write, read: () => files.map(file => fs.readFileSync(file, 'utf8')) });
    } finally {
        if (path.dirname(root) !== tempBase || !path.basename(root).startsWith('reserve-vendor-patches-')) {
            throw new Error('Refusing cleanup outside the test fixture directory');
        }
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test('clean install applies the approved ES/CJS fixes and repeated installation is idempotent', () => fixture(({ root, write, read }) => {
    const unrelated = write('node_modules/unrelated.js', 'keep this file');
    assert.deepEqual(applyVendorPatches(root), { applied: 27, alreadyApplied: 0 });
    const [tabsEs, tabsCjs, delayEs, delayCjs] = read();
    for (const source of [tabsEs, tabsCjs]) {
        assert.doesNotMatch(source, /moreNode = mobile \? null/);
        assert.match(source, /moreNode = \/\*#__PURE__\*\/React\.createElement/);
    }
    for (const source of [delayEs, delayCjs]) assert.equal(source.match(/React\.useEffect/g)?.length, 1);
    assert.match(read().at(-2), /\/\*#__PURE__\*\/Object\.assign\(InternalForm, \{ FormProvider, Field, List, useForm, useWatch \}\)/);
    assert.match(read().at(-1), /envDir: false/);
    assert.doesNotMatch(read().at(-1), /envFile:/);
    assert.deepEqual(applyVendorPatches(root), { applied: 0, alreadyApplied: 27 });
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep this file');
}));

test('QR 2.3.9 and image 1.10.1 keep the decoder fixes and cancelable touch guard', () => fixture(({ root, write, files, read }) => {
    write('node_modules/html5-qrcode/package.json', '{"version":"2.3.9"}');
    write('node_modules/@rc-component/image/package.json', '{"version":"1.10.1"}');
    const original = read();
    assert.throws(() => applyVendorPatches(root), /source mismatch.*useTouchEvent/);
    assert.deepEqual(read(), original);
    const touches = files.filter(file => file.endsWith('useTouchEvent.js'));
    assert.equal(touches.length, 2);
    for (const file of touches) {
        const source = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, source.replace('      e.preventDefault();', '      if (e.cancelable) {\n        e.preventDefault();\n      }'));
    }
    assert.deepEqual(applyVendorPatches(root), { applied: 27, alreadyApplied: 0 });
    assert.deepEqual(applyVendorPatches(root), { applied: 0, alreadyApplied: 27 });
    for (const file of touches) assert.match(fs.readFileSync(file, 'utf8'), /if \(e.cancelable\)/);
}));

test('changed package version fails before any file is patched', () => fixture(({ root, write, read }) => {
    const original = read();
    write('node_modules/@rc-component/util/package.json', '{"version":"1.14.0"}');
    assert.throws(() => applyVendorPatches(root), /Unsupported.*version/);
    assert.deepEqual(read(), original);
}));

test('reviewed upgrades preserve the open property and upstream delay cleanup without duplicating it', () => fixture(({ root, read }) => {
    const delayBefore = read().slice(2, 4);
    assert.deepEqual(applyVendorPatches(root), { applied: 25, alreadyApplied: 0 });
    const [tabsEs, tabsCjs, ...rest] = read();
    for (const source of [tabsEs, tabsCjs]) {
        assert.doesNotMatch(source, /moreNode = mobile \? null/);
        assert.match(source, /open: tabs.length \? open : false/);
    }
    assert.deepEqual(rest.slice(0, 2), delayBefore);
    for (const source of rest.slice(0, 2)) assert.equal(source.match(/React\.useEffect/g)?.length, 1);
    assert.deepEqual(applyVendorPatches(root), { applied: 0, alreadyApplied: 25 });
}, { modern: true }));

test('a source mismatch in the final file leaves earlier files untouched', () => fixture(({ root, files, read }) => {
    fs.writeFileSync(files.at(-1), 'changed upstream source');
    const original = read();
    assert.throws(() => applyVendorPatches(root), /source mismatch/);
    assert.deepEqual(read(), original);
}));

test('unreviewed patches cannot be silently skipped', () => fixture(({ root, write, read }) => {
    const original = read();
    write('patches/unreviewed.patch', 'extra patch');
    assert.throws(() => applyVendorPatches(root), /patch set changed/);
    assert.deepEqual(read(), original);
}));

test('a patch cannot redirect its write outside the approved targets', () => fixture(({ root, write, read }) => {
    const original = read();
    write(`patches/${patchFiles[0]}`, 'diff --git a/../../outside.js b/../../outside.js\n@@ -1,1 +1,1 @@\n-before\n+after\n');
    assert.throws(() => applyVendorPatches(root), /Unexpected target/);
    assert.deepEqual(read(), original);
}));

test('symlinked package files outside node_modules are rejected', () => fixture(({ root, read }) => {
    const original = read();
    assert.throws(() => applyVendorPatches(root), /escapes node_modules/);
    assert.deepEqual(read(), original);
}, { externalTabs: true }));

test('ambiguous original and patched contexts are rejected', () => fixture(({ root, files, read }) => {
    applyVendorPatches(root);
    fs.appendFileSync(files[0], '\n' + tabSource(false));
    const original = read();
    assert.throws(() => applyVendorPatches(root), /source mismatch/);
    assert.deepEqual(read(), original);
}));
