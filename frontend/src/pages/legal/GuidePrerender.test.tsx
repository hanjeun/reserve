import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it } from 'vitest';
import PublicGuide from '../../../guides/guide';
import { guideGroups } from '../../../guides/paths';
import { guideDocument } from '../../../scripts/prerender-guides.mjs';
import { PublicGuideFooter } from '../../components/layout/FooterContent';
import { GUIDE_PAGES } from './GuidePageMetadata';
import guideSections from './guideSections.json';

const shell = readFileSync('index.html', 'utf8').replaceAll('https://reserve.it.kr', 'https://app.example.test');

it.each(guideGroups)('pre-renders the public %s guide inside the existing app without a second client', group => {
    const path = `/guide/${group}` as const;
    const current = GUIDE_PAGES[path];
    const markup = renderToStaticMarkup(<html><head /><body>
        <main><MemoryRouter initialEntries={[path]}>
            <Routes><Route path="/guide/:group" element={<PublicGuide />} /></Routes>
        </MemoryRouter></main>
        <PublicGuideFooter />
        <script src="/other-client.js" />
    </body></html>);
    const html = new DOMParser().parseFromString(guideDocument(shell, markup, group), 'text/html');
    expect(html.title).toBe(current.title + ' | RESERVE');
    expect(html.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(current.description);
    expect(html.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://app.example.test' + path);
    expect(html.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://app.example.test' + path);
    expect(html.querySelector('#root h1')?.textContent).toBe(current.title);
    expect(html.querySelector<HTMLElement>('#root > main')?.dataset.prerenderedGuide).toBe(path);
    expect(html.querySelectorAll('#root > footer')).toHaveLength(1);
    for (const href of ['/guide/user', '/guide/business', '/guide/common', '/terms', '/privacy', '/content-sources', '/?inquiry=open']) {
        expect(html.querySelector(`#root footer a[href="${href}"]`)).not.toBeNull();
    }
    expect(html.querySelectorAll('#root section')).toHaveLength(current.sections.length);
    for (const section of Object.values(guideSections[group])) {
        for (const paragraph of section.paragraphs) expect(html.body.textContent).toContain(paragraph);
    }
    expect(html.querySelectorAll('script[type="module"]')).toHaveLength(1);
    expect(html.querySelector('script[src="/other-client.js"]')).toBeNull();
    expect(html.querySelector('#root a[aria-current="page"]')?.getAttribute('href')).toBe(path);
});

it.each(['admin', 'my-reservations', '../admin', ''])('rejects unlisted paths (%s)', group => {
    expect(() => guideDocument(shell, '', group)).toThrow('Unknown public guide');
});
