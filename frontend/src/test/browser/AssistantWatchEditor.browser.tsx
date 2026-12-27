import { createRef } from 'react';
import { ConfigProvider } from 'antd';
import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import AssistantWatchEditor from '../../components/chat/AssistantWatchEditor';
import AssistantVirtualRows from '../../components/chat/AssistantVirtualRows';
import { buildThemeConfig } from '../../components/common/appProviderConfig';
import { ACCENT_OPTIONS } from '../../hooks/useTheme';
import '../../index.css';

afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('data-theme');
});

it.each(['light', 'dark'])('%s에서 잘못된 인원을 고쳐 확인할 때까지 조건을 넘기지 않아요', async theme => {
    document.documentElement.dataset.theme = theme;
    const review = vi.fn();
    const date = '2099-08-16';
    const watch = { date, from: '18:00', until: '20:00', guests: 2 };
    const task = { kind: 'watch', watch, storePublicId: 'test', expiresAt: Date.parse(date + 'T20:00:00+09:00') } as const;
    const dark = theme === 'dark';
    const accent = dark ? ACCENT_OPTIONS[0].darkMode : ACCENT_OPTIONS[0].light;
    const { container } = render(<ConfigProvider theme={buildThemeConfig(dark, accent)}>
        <AssistantWatchEditor task={task} criteria={watch} review={review} />
    </ConfigProvider>);
    await expect.element(page.getByLabelText('시작 시각')).toHaveFocus();
    const count = page.getByLabelText('인원(명)');
    await count.fill('21');
    await userEvent.keyboard('{Enter}');
    await expect.element(count).toHaveFocus();
    await expect.element(count).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByRole('alert')).toHaveTextContent('1명부터 20명까지 입력해 주세요.');
    expect(review).not.toHaveBeenCalled();
    const report = await axe.run(container);
    expect(report.violations.flatMap(issue => issue.nodes.map(node => [issue.id, node.target, node.failureSummary]))).toEqual([]);
    await count.fill('3');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(review).toHaveBeenCalledExactlyOnceWith({ ...watch, guests: 3 }));
});

it('키보드로 긴 가게 비교 목록의 맨 앞과 맨 뒤를 오갈 수 있어요', async () => {
    const viewport = createRef<HTMLDivElement>();
    const { container } = render(
        <div ref={viewport} role="region" tabIndex={0} aria-label="가게 비교 20곳" style={{ height: 260, overflow: 'auto' }}>
            <AssistantVirtualRows viewport={viewport} count={20} row={index => <>가게 {index + 1}<span>방문 완료 {index}건</span></>} />
        </div>,
    );
    const region = page.getByRole('region');
    await userEvent.tab();
    await expect.element(region).toHaveFocus();
    await expect.element(page.getByRole('listitem').filter({ hasText: '가게 1방문' })).toBeInTheDocument();
    expect(container.querySelectorAll('li').length).toBeLessThan(20);
    await userEvent.keyboard('{End}');
    await expect.element(page.getByRole('listitem').filter({ hasText: '가게 20' })).toHaveAttribute('aria-posinset', '20');
    await userEvent.keyboard('{Home}');
    await expect.element(page.getByRole('listitem').filter({ hasText: '가게 1방문' })).toHaveAttribute('aria-setsize', '20');
});
