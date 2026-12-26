import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { WatchExample } from '../../../.storybook/WatchExamples';
import '../../index.css';

afterEach(cleanup);

async function checkAccessibility(container: HTMLElement) {
    await document.fonts.ready;
    const result = await axe.run(container);
    expect(result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(node => node.target) }))).toEqual([]);
}

it.each([['light', 'standard'], ['dark', 'glass']])(
    '%s · %s에서 자동 예약의 중지 상태와 키보드 접근성을 유지해요', async (theme, surface) => {
        const { container } = render(<WatchExample theme={theme} surface={surface} />);
        const stop = page.getByRole('button', { name: '자동 신청 중지' });
        const status = page.getByRole('status');
        await expect.element(status).toHaveTextContent('빈자리를 확인하고 있어요. 오후 07:10:00까지 확인해요.');
        expect(document.documentElement.dataset.theme).toBe(theme);
        expect(document.documentElement.dataset.surface).toBe(surface);
        await checkAccessibility(container);
        await userEvent.tab();
        await expect.element(stop).toHaveFocus();
        await expect.element(stop).toHaveStyle({ textDecorationLine: 'underline' });
        await userEvent.keyboard('{Enter}');
        await expect.element(stop).toBeDisabled();
        await expect.element(status).toHaveTextContent('자동 신청 중지 여부를 확인하고 있어요.');
        await expect.element(status).not.toHaveTextContent('중지했어요.');
    },
);

it.each([['light', 'glass'], ['dark', 'standard']])(
    '%s · %s에서 선택 표시를 처음부터 이동시키지 않고 방향키와 첫·끝 이동을 지원해요', async (theme, surface) => {
        const { container } = render(<WatchExample theme={theme} surface={surface} selector />);
        const group = page.getByRole('radiogroup', { name: '통계 기간' });
        const day = (days: number) => page.getByRole('radio', { name: days + '일' });
        await expect.element(group).not.toHaveAttribute('data-glass-moving');
        await expect.element(day(30)).toHaveAttribute('aria-checked', 'true');
        await checkAccessibility(container);
        await userEvent.tab();
        await expect.element(day(30)).toHaveFocus();
        await userEvent.keyboard('{ArrowRight}');
        await expect.element(day(90)).toHaveFocus();
        await expect.element(day(90)).toHaveAttribute('aria-checked', 'true');
        await userEvent.keyboard('{Home}');
        await expect.element(day(7)).toHaveFocus();
        await userEvent.keyboard('{End}');
        await expect.element(day(90)).toHaveFocus();
        await expect.element(group).not.toHaveAttribute('data-glass-moving');
        expect(container.querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(1);
    },
);
