import { App, ConfigProvider } from 'antd';
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import MailboxTab from '../../components/admin/MailboxTab';
import '../../index.css';

const subject = '창가 좌석 변경';
const time = '2026-12-24T05:37:42Z';
const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get: read, post: vi.fn(), delete: vi.fn() } }));

afterEach(() => {
    cleanup();
    read.mockReset();
    window.scrollTo(0, 0);
});

it.each([1280, 375])('앞 메일이 늦게 펼쳐져도 선택한 답장을 보여주고 직접 스크롤하면 중단해요 (%i)', async width => {
    const desktop = width >= 768;
    await page.viewport(width, desktop ? 800 : 667);
    const item = { id: 6, title: subject, status: 'PENDING', inboundEmail: true, mailInstant: time };
    read.mockImplementation(async (path: string) => path.endsWith('/thread') ? { messages: [
        { id: 6, received: false, subject: '처음 보낸 메일', text: '원본\n'.repeat(60) },
        { ...item, received: true, subject, text: '답장\n'.repeat(50) },
    ] } : { content: [item], totalElements: 1 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<MemoryRouter initialEntries={['/admin?tab=mailbox']}>
        <ConfigProvider theme={{ token: { motion: false } }}><App><QueryClientProvider client={client}>
            <MailboxTab />
        </QueryClientProvider></App></ConfigProvider>
    </MemoryRouter>);
    await page.getByRole('button', { name: new RegExp(subject) }).click();
    await expect.element(page.getByRole('heading', { name: '받은 답장' })).toBeVisible();
    const articles = container.querySelectorAll('article');
    expect(Array.from(articles, entry => entry.getAttribute('aria-label'))).toEqual(['보낸 메일', '받은 답장']);
    expect(articles[1].getAttribute('aria-current')).toBe('true');
    expect(articles[1].querySelector('time')?.textContent).toContain('14:37');
    const heading = articles[1].querySelector('h5')!;
    const panel = container.querySelector<HTMLElement>('.reserve-mail-detail-scroll');
    expect(Boolean(panel)).toBe(desktop);
    const scroll = panel ?? document.scrollingElement!;
    const checkPosition = () => {
        const y = heading.getBoundingClientRect().top - (panel?.getBoundingClientRect().top ?? 0);
        expect(y).toBeGreaterThanOrEqual(desktop ? 20 : 90);
        expect(y).toBeLessThan(desktop ? 50 : 110);
    };
    await waitFor(checkPosition);
    articles[0].style.paddingBottom = '340px';
    await waitFor(checkPosition);

    heading.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -120 }));
    scroll.scrollTop = 0;
    articles[1].style.paddingBottom = '80px';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(scroll.scrollTop).toBe(0);
    if (!desktop) {
        await page.getByRole('button', { name: '목록으로' }).click();
        await expect.element(page.getByRole('button', { name: new RegExp(subject) })).toHaveFocus();
    }
});
