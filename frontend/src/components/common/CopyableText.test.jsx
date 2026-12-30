import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CopyableText from './CopyableText';

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('CopyableText', () => {
    it('uses the same labeled copy control for a displayed value', () => {
        render(<CopyableText value="ORD-20260922-001" label="주문번호" />);

        expect(screen.getByText('ORD-20260922-001')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '주문번호 복사' })).toBeInTheDocument();
    });

    it('announces completion after the browser copy action', async () => {
        const user = userEvent.setup();
        render(<CopyableText value="ORD-20260922-001" label="주문번호" />);

        await user.click(screen.getByRole('button', { name: '주문번호 복사' }));

        expect(screen.getByRole('button', { name: '주문번호 복사됨' })).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('주문번호를 복사했어요.');
    });

    it('does not render a copy control for an absent value', () => {
        render(<CopyableText value="" fallback="없음" />);

        expect(screen.getByText('없음')).toBeInTheDocument();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('shows one notice and a check mark for keyboard copies without revealing the value', async () => {
        const user = userEvent.setup();
        render(<ConfigProvider theme={{ token: { motion: false } }}>
            <App><CopyableText value="TEST-ONLY" label="복구코드" /></App>
        </ConfigProvider>);
        const button = screen.getByRole('button', { name: '복구코드 복사' });
        await user.tab();
        await user.keyboard('{Enter}');
        expect(await screen.findByText('복사했어요.')).toBeVisible();
        expect(button.querySelector('.anticon-check svg')).toBeInTheDocument();
        expect(button).toHaveFocus();
        expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'off');
        await user.keyboard(' ');
        expect(screen.getAllByText('복사했어요.')).toHaveLength(1);
        expect(document.querySelector('.ant-message')).not.toHaveTextContent('TEST-ONLY');
    });

    it('ignores extra clicks and stale completion while a copy is pending', async () => {
        userEvent.setup();
        const pending = Promise.withResolvers();
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValueOnce(pending.promise);
        const { rerender } = render(<CopyableText value="first" />);
        const button = screen.getByRole('button', { name: '내용 복사' });
        fireEvent.click(button);
        fireEvent.click(button);
        expect(write).toHaveBeenCalledExactlyOnceWith('first');
        rerender(<CopyableText value="second" />);
        await act(async () => pending.resolve());
        expect(button).toHaveAccessibleName('내용 복사');
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('cleans up the protected selection fallback and restores focus even when the browser denies it', async () => {
        const user = userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('blocked'));
        const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
        let selection;
        const command = vi.fn(() => {
            selection = document.querySelector('textarea[data-sentry-block]');
            selection.focus();
            throw new Error('denied');
        });
        Object.defineProperty(document, 'execCommand', { value: command, configurable: true });
        try {
            render(<ConfigProvider theme={{ token: { motion: false } }}>
                <App><CopyableText value="synthetic" /></App>
            </ConfigProvider>);
            const button = screen.getByRole('button', { name: '내용 복사' });
            await user.click(button);
            expect(await screen.findByText(/복사하지 못했어요/)).toBeVisible();
            expect(command).toHaveBeenCalledExactlyOnceWith('copy');
            expect(selection).toHaveValue('');
            expect(selection).not.toBeInTheDocument();
            expect(button).toHaveFocus();
            expect(button).toHaveAccessibleName('내용 복사');
        } finally {
            if (original) Object.defineProperty(document, 'execCommand', original);
            else Reflect.deleteProperty(document, 'execCommand');
        }
    });

    it('restarts the check mark timeout on a second successful copy', async () => {
        userEvent.setup();
        vi.useFakeTimers();
        vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
        render(<CopyableText value="example" />);
        const button = screen.getByRole('button', { name: '내용 복사' });
        await act(async () => { fireEvent.click(button); });
        act(() => vi.advanceTimersByTime(1000));
        await act(async () => { fireEvent.click(button); });
        act(() => vi.advanceTimersByTime(1000));
        expect(button).toHaveAccessibleName('내용 복사됨');
        act(() => vi.advanceTimersByTime(600));
        expect(button).toHaveAccessibleName('내용 복사');
    });

    it('copies the full order number when the last character stays with the inline button', async () => {
        const user = userEvent.setup();
        const orderNumber = 'ORD' + '1234567890'.repeat(3) + 'abcdefg';
        render(<CopyableText value={orderNumber} label="주문번호" wrap />);

        await user.click(screen.getByRole('button', { name: '주문번호 복사' }));

        expect(await navigator.clipboard.readText()).toBe(orderNumber);
        expect(screen.getByRole('status')).toHaveTextContent('주문번호를 복사했어요.');
    });
});
