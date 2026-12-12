import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveBin } from '../resolve-bin.mjs';
import { strict as assert } from 'node:assert';

const script = fileURLToPath(new URL('../audit-preview-release.mjs', import.meta.url));
for (const args of [['--help'], ['origin/dev;echo'], ['-x'], ['origin/dev', 'extra']]) {
    test(`preview audit rejects unsafe or extra ref arguments: ${JSON.stringify(args)}`, () => {
        assert.throws(() => execFileSync(process.execPath, [script, ...args],
            { encoding: 'utf8', stdio: 'pipe', windowsHide: true }), /safe branch name/);
    });
}

test('preview audit compares clean branch differences, missing files and untracked replacements', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'reserve-preview-diff-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const run = (exe, args) => execFileSync(exe, args, { cwd, encoding: 'utf8', windowsHide: true });
    const git = (...args) => run(resolveBin('git'), args);
    const write = (name, data) => writeFileSync(join(cwd, name), data);
    const commit = () => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture');
    git('init', '-q', '-b', 'fixture');
    write('edited', 'base\n');
    write('missing', 'present');
    write('restored', 'same\n');
    git('add', 'edited', 'missing', 'restored');
    commit();
    const base = git('rev-parse', 'HEAD').trim();
    git('rm', '-q', 'missing', 'restored');
    write('edited', 'branch\n');
    git('add', 'edited');
    commit();
    write('restored', 'same\r\n');
    write('new', 'extra');
    const before = git('status', '--porcelain');
    const report = JSON.parse(run(process.execPath, [script, base]));
    assert.deepEqual(report.totals, { added: 1, modified: 1, missing: 1, unchanged: 1 });
    assert.equal(Object.values(report.groups).reduce((sum, count) => sum + count, 0), 3);
    assert.equal(report.records.find(row => row.path === 'restored').difference, 'unchanged');
    assert.equal(report.records.find(row => row.path === 'edited').status, '  ');
    assert.equal(git('status', '--porcelain'), before);
});
