import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { README_DARK_IMAGE_FILENAMES, README_IMAGE_FILENAMES, readmeImageDimensions } from './readme-image-paths.mjs';

const repositoryUrl = new URL('../../', import.meta.url);
const readText = relativePath => readFileSync(new URL(relativePath, repositoryUrl), 'utf8');

test('README screenshots match their manifest, image format and actual viewport', () => {
    const manifest = JSON.parse(readText('docs/images/screenshots.json'));
    const filenames = [...Object.values(README_IMAGE_FILENAMES), ...Object.values(README_DARK_IMAGE_FILENAMES)];
    assert.equal(new Set(filenames).size, 12);
    assert.deepEqual(manifest.files.map(file => file.path).sort(), filenames.sort());
    for (const file of manifest.files) {
        const image = readFileSync(new URL(`docs/images/${file.path}`, repositoryUrl));
        assert.equal(image.byteLength, file.bytes, file.path);
        assert.equal(createHash('sha256').update(image).digest('hex'), file.sha256, file.path);
        if (file.mimeType === 'image/png') assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file.path);
        else { assert.equal(file.mimeType, 'image/jpeg'); assert.equal(image.readUInt16BE(0), 0xffd8, file.path); }
        assert.deepEqual(readmeImageDimensions(image), file.viewport, file.path);
        assert.ok(file.viewport.width >= 1280 && file.viewport.height >= 700, file.path);
    }
});

test('README uses canonical screenshots and the current promotional and architecture images', () => {
    const readme = readText('README.md');
    for (const filename of Object.values(README_IMAGE_FILENAMES)) assert.ok(readme.includes(`docs/images/${filename}`), filename);
    assert.ok(readme.includes('docs/images/RESERVE_Architecture.png'));
    assert.ok(readme.includes('frontend/public/og-image.png'));
    assert.ok(!readme.includes('docs/images/title-light.svg'));
    assert.ok(!readme.includes('docs/images/title-dark.svg'));
    assert.ok(!readme.includes('readme-v2.6/'));
    for (const [file, hash] of [
        ['RESERVE_Architecture.png', 'd9fce8f8882f849bd7359d15a8fd3696ec0d1817ff06908d78c1477098c6652c'],
        ['RESERVE_Architecture-dark.png', 'af7db4bafb77abfc63576609bb2c82dd396d0279147a77194c3bf33cf0146a6f'],
    ]) {
        const architecture = readFileSync(new URL('docs/images/' + file, repositoryUrl));
        assert.equal(createHash('sha256').update(architecture).digest('hex'), hash);
        assert.deepEqual(readmeImageDimensions(architecture), { width: 2048, height: 1256 });
    }
});

test('each README picture pairs dark and light assets with a readable fallback', () => {
    const pictures = readText('README.md').match(/<picture>[\s\S]*?<\/picture>/g);
    const pairs = [
        ['frontend/public/og-image.png', 'docs/images/og-image-dark.png'],
        ['docs/images/RESERVE_Architecture.png', 'docs/images/RESERVE_Architecture-dark.png'],
        ...Object.entries(README_IMAGE_FILENAMES).map(([name, file]) =>
            ['docs/images/' + file, 'docs/images/' + README_DARK_IMAGE_FILENAMES[name]]),
    ];
    assert.equal(pictures.length, pairs.length);
    for (const [light, dark] of pairs) {
        const picture = pictures.find(block => block.includes(`<img src="${light}"`));
        assert.ok(picture, light);
        assert.ok(picture.includes(`media="(prefers-color-scheme: dark)" srcset="${dark}"`), dark);
        assert.ok(picture.includes(`media="(prefers-color-scheme: light)" srcset="${light}"`), light);
        assert.match(picture, /<img [^>]*alt="[^"]+"/);
        const [a, b] = [light, dark].map(file => readFileSync(new URL(file, repositoryUrl)));
        assert.ok(!a.equals(b), dark);
        assert.deepEqual(readmeImageDimensions(b), readmeImageDimensions(a), dark);
    }
    const architectureDoc = readText('docs/technical/architecture.md');
    assert.ok(architectureDoc.includes('srcset="../images/RESERVE_Architecture-dark.png"'));
    assert.ok(architectureDoc.includes('src="../images/RESERVE_Architecture.png"'));
});

test('sharing uses one versioned image on both sites and keeps the messenger cover separate', () => {
    const bytes = readFileSync(new URL('frontend/public/og-image.png', repositoryUrl));
    assert.deepEqual(readmeImageDimensions(bytes), { width: 1200, height: 630 });
    const cover = readFileSync(new URL('frontend/public/images/messenger-cover-light.png', repositoryUrl));
    assert.ok(!bytes.equals(cover));
    const references = new Set();
    for (const file of ['frontend/index.html', 'marketing/index.html']) {
        const html = readText(file);
        for (const tag of ['og:image', 'og:image:secure_url', 'twitter:image']) {
            const entries = [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]+)"/g)]
                .filter(([, key]) => key === tag);
            assert.equal(entries.length, 1, file + ' ' + tag);
            const url = new URL(entries[0][2]);
            assert.equal(url.pathname, '/og-image.png');
            assert.match(url.searchParams.get('v') ?? '', /^\d{8}$/);
            references.add(url.href);
        }
    }
    assert.equal(references.size, 1);
});

test('the capture tool uses the shared filename mapping and no deleted generator', () => {
    const source = readText('frontend/scripts/capture-readme-live.mjs');
    assert.ok(source.includes("from './readme-image-paths.mjs'"));
    assert.ok(source.includes("THEME === 'dark' ? README_DARK_IMAGE_FILENAMES : README_IMAGE_FILENAMES"));
    assert.ok(source.includes('filenames[name]'));
    assert.ok(source.includes('...Object.values(README_DARK_IMAGE_FILENAMES)'));
    assert.ok(!source.includes('readme-v2.6'));
    assert.equal(README_IMAGE_FILENAMES.monitoring, 'grafana.jpg');
});
