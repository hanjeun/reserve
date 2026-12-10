import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import BookingOpeningNotice, { BookingOpeningSubmit } from './BookingOpeningNotice';

const animateDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
afterEach(() => {
    vi.useRealTimers();
    if (animateDescriptor) Object.defineProperty(HTMLElement.prototype, 'animate', animateDescriptor);
    else delete HTMLElement.prototype.animate;
});

it('rolls changed digits upward on the server clock and refreshes once at opening', async () => {
    vi.useFakeTimers();
    const animate = vi.fn(() => ({ cancel: vi.fn(), playState: 'running', pending: false }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    const opensAt = '2026-12-05T20:00:00';
    const deadline = Date.parse(`${opensAt}+09:00`);
    const observedAt = deadline + 60_000;
    vi.setSystemTime(observedAt);
    const onOpen = vi.fn();
    render(<BookingOpeningNotice opening={{ opensAt, from: '2026-12-06', to: '2026-12-12', serverTime: deadline - 2_000 }}
        observedAt={observedAt} onOpen={onOpen} />);

    expect(screen.getByRole('timer', { name: '예약 오픈까지 00:00:02' })).toBeInTheDocument();
    expect(animate).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByRole('timer', { name: '예약 오픈까지 00:00:01' })).toBeInTheDocument();
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0][0]).toEqual([{ transform: 'translateY(0%)' }, { transform: 'translateY(-100%)' }]);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
});

it('keeps ordinary dates open and enables the same submit button exactly at opening', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T19:59:58.250+09:00'));
    const opening = { opensAt: '2026-12-05T20:00:00', from: '2026-12-06', to: '2026-12-12' };
    const onOpen = vi.fn();
    const button = date => <BookingOpeningSubmit opening={opening} visitDate={date} onOpen={onOpen} htmlType="submit">
        예약 신청하기
    </BookingOpeningSubmit>;
    const { rerender } = render(button('2026-12-13'));
    const original = screen.getByRole('button', { name: '예약 신청하기' });
    expect(original).toBeEnabled();
    rerender(button('2026-12-06'));
    expect(original).toBeDisabled();
    expect(screen.getByRole('timer', { name: '예약 오픈까지 00:00:02' })).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(1_750));
    expect(screen.getByRole('button', { name: '예약 신청하기' })).toBe(original);
    expect(original).toBeEnabled();
    expect(onOpen).toHaveBeenCalledTimes(1);
});
