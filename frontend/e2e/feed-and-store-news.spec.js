import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

test.beforeEach(({ page }) => {
    page.on('pageerror', (error) => console.error(error.stack || error.message));
});

const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGYkAAAAASUVORK5CYII=',
    'base64'
);
const profile = {
    publicId: 'f3dd7675-84a3-4339-9e3e-2334cbe762c2',
    nickname: '공개 작성자',
    bio: '',
    useAccountAvatar: false,
};
const config = { enabled: true, imageEnabled: true, maxImages: 6, maxImageBytes: 7340032, deleteGraceDays: 30, benefitApprovalEnabled: true };
const pageData = (content) => ({
    content,
    page: { number: 0, size: 12, totalElements: content.length, totalPages: content.length ? 1 : 0 },
});

async function setup(page, role) {
    const state = { profile: null, news: [], posts: [], reviews: [], uploads: 0, saved: null };
    await page.route('**/api/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (!path.startsWith('/api/')) return route.continue();
        let data = [];
        if (path === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: { id: 9, name: '비공개 계정 이름', email: 'local@example.test', role, termsAgreed: true }, refreshPossible: false } } }); }
        if (path === '/api/member/me')
            data = { id: 9, name: '비공개 계정 이름', email: 'local@example.test', role, termsAgreed: true };
        else if (path === '/api/feed/config' || path === '/api/store-news/config') data = config;
        else if (path === '/api/feed/me/profile') {
            if (request.method() === 'PUT') state.profile = { ...profile, ...request.postDataJSON() };
            data = state.profile;
        } else if (path === '/api/store-news/stores') data = [{ id: 12, name: '내 가게' }];
        else if (['/api/feed/media', '/api/store-news/media'].includes(path) && request.method() === 'POST') {
            expect(request.headers()['content-type']).toContain('multipart/form-data');
            state.uploads++;
            data = { id: state.uploads, url: `${path}/${state.uploads}`, width: 1, height: 1 };
        } else if (/^\/api\/(?:feed|store-news)\/media\/\d+$/.test(path)) {
            return route.fulfill({ body: image, contentType: 'image/png' });
        } else if (path === '/api/store-news' && request.method() === 'POST') {
            const values = request.postDataJSON();
            state.saved = values;
            data = {
                ...values,
                id: 7,
                publicId: '00000000-0000-4000-8000-000000000007',
                revision: 0,
                state: values.draft ? 'DRAFT' : 'PUBLISHED',
                benefitState: values.benefitRequested ? 'PENDING' : 'NONE',
                storeName: '내 가게',
                images: values.mediaIds.map((id) => ({ id, url: `/api/store-news/media/${id}`, width: 1, height: 1 })),
                excerpt: values.content,
                createdAt: new Date().toISOString(),
            };
            state.news = [data];
        } else if (path === '/api/feed/posts' && request.method() === 'POST') {
            const values = request.postDataJSON();
            state.saved = values;
            data = {
                ...values,
                id: 8,
                publicId: '00000000-0000-4000-8000-000000000008',
                revision: 0,
                state: values.draft ? 'DRAFT' : 'PUBLISHED',
                author: state.profile,
                store: null,
                promotion: null,
                createdAt: new Date().toISOString(),
                images: values.mediaIds.map((id) => ({ id, url: `/api/feed/media/${id}`, width: 1, height: 1 })),
            };
            state.posts = [data];
        } else if (path === '/api/promotions/public') data = pageData(state.news.filter(item => item.benefitState === 'APPROVED'));
        else if (path === '/api/reviews/my') data = pageData(state.reviews);
        else if (path === '/api/feed/posts' || path === '/api/feed/me/posts') data = pageData(state.posts);
        else if (path.endsWith('/unread')) data = 0;
        return route.fulfill({ json: { success: true, data } });
    });
    return state;
}

test('personal activity gives review and feed text and photos the full content column', async ({ page }) => {
    const state = await setup(page, 'MEMBER');
    const photo = { id: 1, url: '/api/feed/media/1', width: 640, height: 480 };
    const storeId = '00000000-0000-4000-8000-000000000012';
    const postId = '00000000-0000-4000-8000-000000000008';
    const content = '사진과 함께 남긴 긴 본문이에요. '.repeat(8).trim();
    state.reviews = [{ id: 7, mine: true, authorAlias: '익명 손님', storePublicId: storeId, storeName: '테스트 가게',
        rating: 5, title: '방문 후기', content, photos: [photo], createdAt: '2026-11-01T10:30:00' }];
    state.posts = [{ id: 8, publicId: postId, mine: true, state: 'PUBLISHED', author: profile,
        content, images: [photo], createdAt: '2026-11-01T10:30:00' }];

    await page.goto('/my-activity?tab=reviews');
    for (const tab of ['내 리뷰', '내 게시글']) {
        if (tab === '내 게시글') await page.getByRole('radio', { name: tab }).click();
        const card = page.getByRole('region', { name: tab }).getByRole('article');
        const body = card.getByText(content, { exact: true });
        await expect(body).toBeVisible();
        await expect(card.locator('.reserve-feed-media-item')).toBeVisible();
        const bounds = await body.evaluate(node => {
            const article = node.closest('article');
            const row = article.getBoundingClientRect();
            const style = getComputedStyle(article);
            const text = node.getBoundingClientRect();
            const avatar = article.querySelector('.reserve-feed-post-avatar')?.getBoundingClientRect();
            const photo = article.querySelector('.reserve-feed-media-item').getBoundingClientRect();
            return { textLeft: text.left, textRight: text.right, avatarRight: avatar?.right ?? row.right,
                rightEdge: row.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
                rowWidth: row.width, photoWidth: photo.width, textWidth: text.width };
        });
        expect(bounds.textLeft).toBeGreaterThan(bounds.avatarRight);
        expect(Math.abs(bounds.rightEdge - bounds.textRight)).toBeLessThanOrEqual(1);
        expect(bounds.textWidth).toBeGreaterThan(bounds.rowWidth / 2);
        expect(bounds.photoWidth).toBeGreaterThan(bounds.textWidth / 2);
        const link = tab === '내 리뷰' ? card.getByRole('link', { name: '테스트 가게' }) : card.getByRole('link', { name: '게시물 상세 보기' });
        await expect(link).toHaveAttribute('href', tab === '내 리뷰' ? '/store/' + storeId : '/feed/posts/' + postId);
    }
});

test('benefits write icon opens the approval writer directly and keeps a photo application private until approved', async ({
    page,
}, testInfo) => {
    const state = await setup(page, 'BUSINESS');
    await page.goto('/benefits');
    const write = page.getByRole('button', { name: '가게 소식 작성', exact: true });
    await expect(write).toBeEnabled();
    await expect(write).toHaveCSS('width', '44px');
    await expect(write).toHaveCSS('height', '44px');
    await expect(page.getByRole('link', { name: '내 가게 소식 관리' })).toHaveAttribute('href', '/business?tab=news');
    await write.click();
    expect(new URL(page.url()).pathname).toBe('/benefits');
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ newsType: 'all', period: 'ONGOING', page: '1' });
    const editor = page.getByRole('dialog', { name: /새 가게 소식|가게 소식 미리보기/ });
    await editor.getByRole('textbox', { name: '가게 소식 제목' }).fill('새로운 가게 소식');
    await editor.getByRole('textbox', { name: '가게 소식 본문' }).fill('같은 원문으로 전하는 소식이에요.');
    await editor
        .getByLabel('혜택 사진 선택')
        .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: image });
    await expect(editor).toContainText('혜택은 승인 후 공개돼요.');
    await editor.getByRole('button', { name: '미리보기', exact: true }).click();
    await expect(editor.getByText('새로운 가게 소식', { exact: true })).toBeVisible();
    await expect(editor.locator('.reserve-benefit-description')).toHaveText('같은 원문으로 전하는 소식이에요.');
    await page.screenshot({ path: testInfo.outputPath('benefit-preview.png') });
    await editor.getByRole('button', { name: '혜택 신청', exact: true }).click();
    await expect(editor).not.toBeVisible();
    await expect(page.getByRole('link', { name: '내 가게 · 새로운 가게 소식 소식 보기' })).toHaveCount(0);
    expect(state.uploads).toBe(1);
    expect(state.saved).toMatchObject({
        storeId: 12,
        mediaIds: [1],
        feedEnabled: false,
        benefitRequested: true,
        draft: false,
        newsType: 'NEWS',
    });
    expect(state.news[0].benefitState).toBe('PENDING');
    // 공개 목록에는 합성 검수에서 승인한 신청만 포함한다.
    state.news[0].benefitState = 'APPROVED';
    await page.reload();
    const approved = page.getByRole('link', { name: '내 가게 · 새로운 가게 소식 소식 보기' });
    await expect(approved).toBeVisible();
    await expect(approved.locator('.reserve-benefit-description')).toHaveText('같은 원문으로 전하는 소식이에요.');
    await page.screenshot({ path: testInfo.outputPath('benefits-approved.png') });
});

for (const theme of ['light', 'dark']) test(`photo uploads keep the add tile first and separate preview from removal (${theme})`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('reserve:theme', value), theme);
    await setup(page, 'BUSINESS');
    await page.goto('/benefits');
    await page.getByRole('button', { name: '가게 소식 작성', exact: true }).click();
    const editor = page.getByRole('dialog', { name: /새 가게 소식|가게 소식 미리보기/ });
    await editor.getByLabel('혜택 사진 선택').setInputFiles(Array.from({ length: 5 }, (_, index) => ({
        name: `photo-${index}.png`, mimeType: 'image/png', buffer: image,
    })));
    const list = editor.locator('.reserve-picture-upload .ant-upload-list-picture-card');
    const photos = list.locator(':scope > .ant-upload-list-item-container');
    await expect(photos).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    await list.evaluate(async node => {
        const animations = node.getAnimations({ subtree: true }).filter(animation => Number.isFinite(animation.effect.getComputedTiming().iterations));
        await Promise.allSettled(animations.map(animation => animation.finished));
    });
    const add = list.locator(':scope > .ant-upload-select');
    const position = async locator => locator.evaluate(node => {
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
    });
    const initial = await position(add);
    const first = await position(photos.first());
    expect(initial.x + initial.width).toBeLessThanOrEqual(first.x);
    await expect.poll(async () => Math.abs((await position(add)).y - (await position(photos.first())).y)).toBeLessThan(1);
    await list.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await expect.poll(async () => Math.abs((await position(add)).x - initial.x)).toBeLessThan(1);
    const thumbnail = photos.last().locator('.reserve-photo-upload-thumbnail');
    const preview = thumbnail.getByRole('button', { name: /미리보기$/ });
    const remove = thumbnail.getByRole('button', { name: /삭제$/ });
    await preview.focus();
    const thumbnailBox = await position(thumbnail);
    const previewBox = await position(preview);
    const removeBox = await position(remove);
    for (const box of [previewBox, removeBox]) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(previewBox.x).toBeCloseTo(thumbnailBox.x, 0);
    expect(previewBox.y).toBeCloseTo(thumbnailBox.y, 0);
    expect(previewBox.width).toBeCloseTo(thumbnailBox.width / 2, 0);
    expect(previewBox.height).toBeCloseTo(thumbnailBox.height, 0);
    expect(removeBox.x).toBeCloseTo(previewBox.x + previewBox.width, 0);
    expect(removeBox.width).toBeCloseTo(previewBox.width, 0);
    expect(removeBox.height).toBeCloseTo(thumbnailBox.height, 0);
    await preview.click({ position: { x: 4, y: 4 } });
    await expect(page.locator('.reserve-image-preview img')).toBeVisible();
    await expect(photos).toHaveCount(5);
});

test('an ordinary member chooses a public profile and publishes a photo without a store or real-name disclosure', async ({ page }, testInfo) => {
    const state = await setup(page, 'USER');
    await page.goto('/feed');
    await page.getByRole('button', { name: '새 글 작성', exact: true }).click();
    const publicProfile = page.getByRole('dialog', { name: '프로필 만들기' });
    await publicProfile.getByRole('textbox', { name: '공개 닉네임' }).fill(profile.nickname);
    await publicProfile.getByRole('combobox', { name: '프로필 공개 범위' }).click();
    await page.getByText('전체 공개', { exact: true }).last().click();
    await publicProfile.getByRole('button', { name: '저장하고 작성하기', exact: true }).click();
    expect(state.profile).toMatchObject({ nickname: profile.nickname, visibility: 'PUBLIC' });
    const editor = page.getByRole('dialog', { name: /피드 글쓰기|게시물 미리보기/ });
    await editor.getByRole('textbox', { name: '게시물 글' }).fill('회원 모두가 나누는 일상이에요.');
    await editor
        .getByLabel('피드 사진 선택')
        .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: image });
    await expect(editor.getByRole('combobox', { name: '연결할 내 가게' })).toHaveCount(0);
    await editor.getByRole('button', { name: '미리보기', exact: true }).click();
    await expect(editor.getByRole('article')).toHaveText(/공개 작성자/);
    await editor.getByRole('button', { name: '게시하기', exact: true }).click();
    await expect(editor).not.toBeVisible();
    await expect(page.getByRole('article', { name: '공개 작성자의 게시물' })).toContainText(
        '회원 모두가 나누는 일상이에요.'
    );
    await expect(page.locator('.reserve-feed-page')).not.toContainText('비공개 계정 이름');
    expect(state.saved).toMatchObject({ storeId: null, mediaIds: [1], draft: false });
    expect(state.saved).not.toHaveProperty('promotionId');
    expect(state.uploads).toBe(1);
    await page.screenshot({ path: testInfo.outputPath('feed-published.png') });
});
