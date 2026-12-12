import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveBin } from './resolve-bin.mjs';

// 조회만 수행하며 두 작업트리의 파일·Git 상태·원격 참조를 변경하지 않는다.
const gitBinary = resolveBin('git');
const git = (...args) => execFileSync(gitBinary, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true });
const base = process.argv[2] || 'origin/dev';
if (process.argv.length > 3 || !/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(base)) {
    throw new Error('Use one safe branch name or commit SHA, not options or expressions.');
}
const root = git('rev-parse', '--show-toplevel').trim();
const baseSha = git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim();
const baseline = new Map(git('ls-tree', '-rz', baseSha).split('\0').filter(Boolean).map(row => {
    const tab = row.indexOf('\t');
    const metadata = row.slice(0, tab);
    const path = row.slice(tab + 1);
    return [path, metadata.split(' ')[2]];
}));
const groupOf = path => {
    if (/^(Claude outputs\/|docs\/design-system\/snapshots\/|frontend\/design-previews\/)/.test(path)) return 'preserve-evidence';
    if (/(CICD|workflows\/(?:CI|CD)\.yml|docker|nginx|backup|restore|post-deploy|grafana|promtail|metrics|monitoring)/i.test(path)) return 'deploy-recovery-monitoring';
    if (/(config\/|member\/|auth|session|password|oauth|Token|Cookie)/i.test(path)) return 'account-session';
    if (/(payment|refund|advertisement|AdBanner|AdPreview|AdMark)/i.test(path)) return 'payment-advertising';
    if (/(chat|messenger|conversation|inquiry|EmailService)/i.test(path)) return 'messaging-inquiry';
    if (/(store|search|tourism|region|benefit|seo|sitemap|discovery)/i.test(path)) return 'discovery-content';
    return 'shared-ui-docs-review';
};
const records = [];
const changed = new Map();
const rows = git('--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0');
for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
    const status = row.slice(0, 2);
    const path = row.slice(3);
    const oldPath = /[RC]/.test(status) ? rows[++index] : undefined;
    changed.set(path, { status, ...(oldPath ? { oldPath } : {}) });
}
// 오래된 프리뷰에서 수정하지 않은 파일도 기준 브랜치와 다를 수 있어요.
const current = new Set(git('-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--full-name')
    .split('\0').filter(Boolean));
const objectFormat = git('rev-parse', '--show-object-format').trim();
// Git 객체 ID는 비교에만 쓰고 보고용 무결성 값은 별도로 계산해요.
const blobId = bytes => createHash(objectFormat).update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
const totals = { added: 0, modified: 0, missing: 0, unchanged: 0 };
for (const path of new Set([...baseline.keys(), ...current, ...changed.keys()])) {
    const absolute = resolve(root, path);
    const stat = current.has(path) ? lstatSync(absolute, { throwIfNoEntry: false }) : null;
    const bytes = stat?.isSymbolicLink() ? readlinkSync(absolute, { encoding: 'buffer' })
        : stat?.isFile() ? readFileSync(absolute) : null;
    const baseBlob = baseline.get(path) ?? null;
    const identicalBytesToDev = bytes !== null && baseBlob === blobId(bytes);
    const sameContent = identicalBytesToDev || (bytes !== null && baseBlob && !bytes.includes(0) && bytes.includes('\r\n')
        && baseBlob === blobId(Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')));
    const difference = sameContent || (!bytes && !baseBlob) ? 'unchanged' : !baseBlob ? 'added' : bytes ? 'modified' : 'missing';
    if (baseBlob || bytes) totals[difference]++;
    if (sameContent && !changed.has(path)) continue;
    records.push({ path, ...(changed.get(path) ?? { status: '  ' }), difference, group: groupOf(path),
        sha256: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
        bytes: bytes?.length ?? 0, baseBlob, identicalBytesToDev });
}
const groups = {};
for (const record of records) {
    if (record.difference !== 'unchanged') groups[record.group] = (groups[record.group] ?? 0) + 1;
}
const manifest = { createdAt: new Date().toISOString(), root, head: git('rev-parse', 'HEAD').trim(),
    branch: git('branch', '--show-current').trim(), base, baseSha, totals, groups, records };
process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
