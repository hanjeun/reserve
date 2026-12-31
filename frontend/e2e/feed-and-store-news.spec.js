import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import { dragPhotoToTrash } from './photo-touch.mjs';
import { store } from './fixtures/reservation-release-preview';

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

async function expectEditorActions(editor) {
    const controls = editor.locator('.reserve-modal-actions > button');
    await expect(controls).toHaveCount(4);
    const boxes = await controls.evaluateAll(nodes => nodes.map(button => ({
        top: button.offsetTop, left: button.offsetLeft, right: button.offsetLeft + button.offsetWidth,
        fits: button.scrollWidth <= button.clientWidth + 1,
    })));
    expect(boxes[0].top).toBe(boxes[1].top);
    expect(boxes[2].top).toBe(boxes[3].top);
    if (await editor.evaluate(() => window.matchMedia('(max-width: 575px)').matches)) {
        expect(boxes[2].top).toBeGreaterThan(boxes[0].top);
        expect(boxes[0].left).toBe(boxes[2].left);
        expect(boxes[1].left).toBe(boxes[3].left);
        expect(boxes[1].right).toBe(boxes[3].right);
    } else {
        expect(boxes[2].top).toBe(boxes[0].top);
        expect(boxes[2].left).toBeGreaterThan(boxes[1].right);
        expect(boxes[3].left - boxes[2].right).toBeGreaterThan(boxes[1].left - boxes[0].right);
    }
    expect(boxes[1].left).toBeGreaterThan(boxes[0].left);
    expect(boxes.every(button => button.fits)).toBe(true);
}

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

test('프로필에서 공개 항목만 표시하고 허용된 개인 대화를 한 번 열어요', async ({ page, isMobile }) => {
    await setup(page, 'USER');
    const author = { ...profile, nickname: '공개 프로필 사용자', mine: false, canMessage: true,
        activityAccess: { stores: true, reviews: true, posts: false, comments: false } };
    const room = { roomId: 55, type: 'DIRECT', viewerRole: 'MEMBER', title: author.nickname,
        counterpartPublicProfileId: author.publicId, canSend: true, messages: [] };
    const respond = (route, data) => route.fulfill({ json: { success: true, data } });
    const opens = [];
    const deniedReads = [];
    await page.route('**/api/profiles/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/profiles/' + author.publicId) return respond(route, author);
        if (!path.endsWith('/stores') && !path.endsWith('/reviews')) deniedReads.push(path);
        return respond(route, pageData([]));
    });
    await page.route('**/api/feed/interactions/config', route => respond(route, { enabled: true }));
    await page.route('**/api/feed/me/profile-favorites/*', route => respond(route, false));
    await page.route('**/api/chat/direct/**', route => {
        const path = new URL(route.request().url()).pathname;
        expect(route.request().method()).toBe('POST');
        if (path !== '/api/chat/direct/rooms/55/open') opens.push(path);
        return respond(route, room);
    });
    await page.goto('/profile/' + author.publicId + '?tab=comments');
    const heading = page.locator('.reserve-profile-heading');
    const heart = heading.getByRole('button', { name: '프로필 좋아요', exact: true });
    const chat = heading.getByRole('button', { name: '메시지 보내기' });
    await expect(heart).toBeVisible();
    await expect(chat).toBeVisible();
    await expect(heading.getByRole('tab', { name: '가게', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(heading.getByRole('tab', { name: /댓글|게시물|찜/ })).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const [nameBox, heartBox, chatBox, tabsBox] = await Promise.all([
        heading.getByRole('heading', { name: author.nickname }), heart, chat, heading.getByRole('tablist'),
    ].map(element => element.boundingBox()));
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(heartBox.x);
    expect(heartBox.x + heartBox.width).toBeLessThanOrEqual(chatBox.x);
    expect(chatBox.x + chatBox.width).toBeLessThanOrEqual(page.viewportSize().width);
    expect(Math.abs(heartBox.y - chatBox.y)).toBeLessThanOrEqual(1);
    expect(chatBox.y + chatBox.height).toBeLessThanOrEqual(tabsBox.y);
    expect(deniedReads).toEqual([]);
    await chat.click();
    await expect(page.getByRole('textbox', { name: '메시지 입력' })).toBeVisible();
    if (isMobile) await expect(page).toHaveURL(url => url.pathname === '/messages');
    else await expect(page.getByRole('dialog', { name: '메시지' })).toBeVisible();
    expect(opens).toEqual([`/api/chat/direct/profiles/${author.publicId}/open`]);
});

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
    await page.route('**/api/favorites/my*', route => route.fulfill({ json: { success: true,
        data: [{ id: 1, storeId: 12, storePublicId: storeId, storeName: '관심 가게', storeCategory: '카페' }] } }));

    await page.goto('/my-activity?tab=reviews');
    await expect(page).toHaveURL('/profile?tab=reviews');
    const column = page.locator('.reserve-feed-page');
    const tabs = column.getByRole('tablist');
    await expect(tabs).toBeVisible();
    const { x, width } = await column.boundingBox();
    const tabBounds = await tabs.boundingBox();
    expect(width).toBeLessThanOrEqual(640);
    for (const tab of ['리뷰', '게시물']) {
        if (tab === '게시물') await tabs.getByRole('tab', { name: tab, exact: true }).click();
        const card = column.getByRole('article');
        const body = card.getByText(content, { exact: true });
        await expect(body).toBeVisible();
        expect(await column.boundingBox()).toMatchObject({ x, width });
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
                rowWidth: row.width, photoLeft: photo.left, photoWidth: photo.width, photoHeight: photo.height, textWidth: text.width };
        });
        expect(bounds.textLeft).toBeGreaterThan(bounds.avatarRight);
        expect(Math.abs(bounds.rightEdge - bounds.textRight)).toBeLessThanOrEqual(1);
        expect(bounds.textWidth).toBeGreaterThan(bounds.rowWidth / 2);
        expect(Math.abs(bounds.photoLeft - bounds.textLeft)).toBeLessThanOrEqual(1);
        expect(bounds.photoWidth).toBeLessThanOrEqual(bounds.textWidth + 1);
        expect(Math.abs(bounds.photoWidth / bounds.photoHeight - 4 / 3)).toBeLessThan(0.02);
        const link = card.getByRole('link', { name: tab === '리뷰' ? '가게에서 이 리뷰 보기 · 방문 후기' : '게시물 상세 보기', exact: true });
        await expect(link).toHaveAttribute('href', tab === '리뷰' ? `/store/${storeId}?reviewId=7` : `/feed/posts/${postId}`);
    }

    await tabs.getByRole('tab', { name: '찜', exact: true }).click();
    const favorites = page.getByRole('region', { name: '찜', exact: true });
    await expect(favorites.getByText('관심 가게', { exact: true })).toBeVisible();
    await expect(column.getByRole('heading', { name: '프로필', exact: true })).toBeVisible();
    expect(await tabs.boundingBox()).toMatchObject({ x: tabBounds.x, width: tabBounds.width });
    expect(await column.boundingBox()).toMatchObject({ x, width });
    const grid = favorites.locator('.rsv-fav-grid');
    expect(await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(width >= 504 ? 2 : 1);
});

const reviewAppearance = card => card.evaluate(article => {
    const byline = article.querySelector('.reserve-feed-post-byline');
    const rating = article.querySelector('.reserve-review-stars');
    const menu = article.querySelector('.reserve-feed-more');
    const title = article.querySelector('.reserve-review-title');
    const style = getComputedStyle(rating);
    const box = element => {
        const { width, height } = element.getBoundingClientRect();
        return [width, height];
    };
    return {
        padding: getComputedStyle(article).padding, bylineWrap: getComputedStyle(byline).flexWrap,
        ratingSize: style.fontSize, ratingColor: style.color, star: box(rating.querySelector('svg')),
        menu: box(menu), titleSize: getComputedStyle(title).fontSize, titleMargin: getComputedStyle(title).marginBottom,
        avatar: box(article.querySelector('.reserve-feed-post-avatar')), bodyInset: title.getBoundingClientRect().left - byline.getBoundingClientRect().left,
    };
});

test('personal reviews match the store card and use the same keyboard owner menu', async ({ page }) => {
    const state = await setup(page, 'MEMBER');
    const storeId = '00000000-0000-4000-8000-000000000012';
    const row = { id: 7, mine: true, storeId: 12, storePublicId: storeId, storeName: '테스트 가게', authorAlias: '익명 손님',
        rating: 4, title: '다시 방문한 후기', content: '직접 다녀온 가게의 방문 후기예요.', createdAt: '2026-11-01T10:30:00' };
    state.reviews = [row];
    const answer = (route, data) => route.fulfill({ json: { success: true, data } });
    await page.route('**/api/stores/' + storeId, route => answer(route, { ...store, id: 12, publicId: storeId, address: null, reviewCount: 1 }));
    await page.route('**/api/reviews/store/12*', route => answer(route, { content: [row], next: null }));
    let saves = 0;
    await page.route('**/api/reviews/7', route => {
        if (['PUT', 'PATCH'].includes(route.request().method())) saves++;
        return answer(route, row);
    });
    await page.goto('/my-activity?tab=reviews');
    const review = page.locator('.reserve-feed-page').getByRole('article');
    await expect(review.getByText('테스트 가게', { exact: true })).toHaveCount(0);
    const menu = review.getByRole('button', { name: '리뷰 메뉴' });
    await menu.focus();
    await menu.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: '리뷰 삭제' })).toBeVisible();
    const editAction = page.getByRole('menuitem', { name: '리뷰 수정' });
    await expect(editAction).toBeFocused();
    await page.keyboard.press('Enter');
    const form = page.getByRole('form', { name: '리뷰 수정' });
    await expect(form.getByRole('textbox', { name: '리뷰 제목' })).toBeFocused();
    await expect(form.getByRole('checkbox', { name: '내 계정으로 작성' })).not.toBeChecked();
    await form.getByRole('button', { name: '취소' }).press('Enter');
    await expect(menu).toBeFocused();
    expect(saves).toBe(0);
    const activityAppearance = await reviewAppearance(review);
    expect(activityAppearance.ratingSize).toBe('15px');
    await review.getByRole('link', { name: '가게에서 이 리뷰 보기 · 다시 방문한 후기' }).press('Enter');
    const target = page.getByRole('article').filter({ hasText: row.content });
    await expect(target).toBeFocused();
    await expect(target.getByRole('button', { name: '리뷰 메뉴' })).toBeVisible();
    expect(await reviewAppearance(target)).toEqual(activityAppearance);
});

test('personal activity keeps photo and reaction targets independent from card navigation', async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: isMobile ? 'reduce' : 'no-preference' });
    const state = await setup(page, 'MEMBER');
    const storeId = '00000000-0000-4000-8000-000000000012';
    const postId = '00000000-0000-4000-8000-000000000008';
    const photos = [41, 42].map(id => {
        const url = `/api/reviews/7/photos/${id}`;
        return { id, url, displayUrl: `${url}?size=display`, thumbnailUrl: `${url}?size=thumbnail`, width: 640, height: 480 };
    });
    const reviewStatus = { liked: false, likeCount: 2, commentCount: 1 };
    const postStatus = { type: 'POST', targetId: 8, liked: false, likeCount: 4, commentCount: 1 };
    state.reviews = [{ id: 7, mine: true, storeId: 12, storePublicId: storeId, storeName: '테스트 가게',
        authorAlias: '익명 손님', rating: 5, title: '방문 후기', content: '사진을 두 장 남겼어요.',
        photos, interactions: reviewStatus, createdAt: '2026-11-01T10:30:00' }];
    state.posts = [{ id: 8, publicId: postId, mine: true, state: 'PUBLISHED', author: profile, content: '작성한 게시글이에요.',
        images: [], interactionStatus: postStatus, createdAt: '2026-11-01T10:30:00' }];
    const answer = (route, data) => route.fulfill({ json: { success: true, data } });
    await page.route('**/api/stores/' + storeId, route => answer(route, { ...store, id: 12, publicId: storeId, address: null, reviewCount: 21 }));
    const focusReads = [];
    await page.route('**/api/reviews/store/12*', route => {
        const focusId = new URL(route.request().url()).searchParams.get('focusId');
        focusReads.push(focusId);
        const newer = Array.from({ length: 10 }, (_, i) => ({
            id: 21 - i, rating: 4, content: '최근 방문 후기 ' + i, createdAt: '2026-11-10T10:00:00',
        }));
        return answer(route, { content: focusId === '7' ? [...newer, state.reviews[0]] : newer, next: null });
    });
    await page.route('**/api/reviews/7/photos/*', route => route.fulfill({ body: image, contentType: 'image/png' }));
    await page.route('**/api/reviews/7/like', route => {
        expect(route.request().method()).toBe('PUT');
        expect(route.request().postDataJSON()).toEqual({ liked: true });
        Object.assign(reviewStatus, { liked: true, likeCount: 3 });
        return answer(route, { liked: true, likeCount: 3 });
    });
    await page.route('**/api/reviews/7/comments*', route => answer(route, pageData([
        { id: 31, authorName: '다른 방문자', content: '이 리뷰에 남긴 댓글이에요.', createdAt: '2026-11-01T11:00:00Z', mine: false },
    ])));
    await page.route('**/api/feed/interactions/config', route => answer(route, { enabled: true }));
    await page.route('**/api/feed/likes/POST/8', route => {
        if (route.request().method() === 'PUT') {
            expect(route.request().postDataJSON()).toEqual({ liked: true });
            Object.assign(postStatus, { liked: true, likeCount: 5 });
        }
        return answer(route, postStatus);
    });
    await page.route(`**/api/feed/posts/${postId}`, route => answer(route, state.posts[0]));
    await page.route('**/api/feed/posts/8/comments*', route => answer(route, pageData([])));

    await page.goto('/my-activity?tab=reviews');
    const review = page.locator('.reserve-feed-page article.reserve-review-scroll-target');
    const secondPhoto = review.getByAltText('리뷰 사진 2', { exact: true });
    await secondPhoto.scrollIntoViewIfNeeded();
    await expect(secondPhoto).toHaveAttribute('src', photos[1].displayUrl);
    if (isMobile) await secondPhoto.tap();
    else await secondPhoto.click();
    const viewer = page.locator('.reserve-image-preview');
    await expect(viewer.locator('.ant-image-preview-progress')).toHaveText('2 / 2');
    await expect(viewer.locator('.ant-image-preview-img')).toHaveAttribute('src', photos[1].url);
    await viewer.locator('.ant-image-preview-close').click();
    await expect(viewer).toBeHidden();
    await expect(page).toHaveURL('/profile?tab=reviews');
    await review.getByRole('button', { name: '좋아요', exact: true }).click();
    await expect(review.getByRole('button', { name: '좋아요 취소' })).toHaveText('3');
    await review.getByRole('button', { name: '댓글 보기' }).click();
    await expect(review.getByRole('region', { name: '리뷰 댓글' })).toContainText('이 리뷰에 남긴 댓글이에요.');
    await expect(page).toHaveURL('/profile?tab=reviews');
    await review.getByRole('button', { name: '댓글 접기' }).click();
    const cardPadding = { position: { x: 6, y: 6 } };
    if (isMobile) await review.tap(cardPadding);
    else await review.click(cardPadding);
    await expect(page).toHaveURL(`/store/${storeId}?reviewId=7`);
    const target = page.locator('article.reserve-review-scroll-target').filter({ hasText: '사진을 두 장 남겼어요.' });
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    expect(focusReads).toEqual(['7']);
    await page.goBack();
    await page.getByRole('tab', { name: '게시물', exact: true }).click();

    const post = page.locator('.reserve-feed-page').getByRole('article');
    await expect(post.getByRole('button', { name: '게시물 공유' })).toBeVisible();
    await post.getByRole('button', { name: '좋아요', exact: true }).click();
    await expect(post.getByRole('button', { name: '좋아요 취소' })).toHaveText('5');
    await expect.poll(() => postStatus.liked).toBe(true);
    await expect(page).toHaveURL('/profile?tab=posts');
    const postPath = `/feed/posts/${postId}`;
    await post.getByRole('link', { name: '댓글 보기' }).click();
    await expect(page).toHaveURL(`${postPath}#comments`);
    await page.goBack();
    await post.getByRole('link', { name: '게시물 상세 보기', exact: true }).click();
    await expect(page).toHaveURL(postPath);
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
    await expectEditorActions(editor);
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

for (const theme of ['light', 'dark']) test(`photo uploads keep the add tile first and separate preview from removal (${theme})`, async ({ page }, testInfo) => {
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
    await expect(list).toHaveCSS('flex-wrap', 'wrap');
    await expect.poll(() => list.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const thumbnail = photos.last().locator('.reserve-photo-upload-thumbnail');
    const preview = thumbnail.getByRole('button', { name: /미리보기$/ });
    const remove = thumbnail.getByRole('button', { name: /삭제$/ });
    await preview.focus();
    await preview.press('Tab');
    await expect(remove).toBeFocused();
    await remove.press('Shift+Tab');
    await expect(preview).toBeFocused();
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
    if (testInfo.project.use.hasTouch) await preview.tap();
    else await preview.click({ position: { x: 4, y: 4 } });
    const viewer = page.locator('.reserve-image-preview');
    await expect(viewer.locator('img')).toBeVisible();
    await expect(photos).toHaveCount(5);
    await viewer.locator('.ant-image-preview-close').click();
    await expect(viewer).toBeHidden();
    if (testInfo.project.use.hasTouch) {
        await dragPhotoToTrash(page, preview, remove, true);
        await expect(photos).toHaveCount(5);
        await dragPhotoToTrash(page, preview, remove);
    } else await remove.click();
    await expect(photos).toHaveCount(4);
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
    await expectEditorActions(editor);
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
