import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Form } from 'antd';
import dayjs from 'dayjs';
import BookingCalendar from './BookingCalendar';

const state = vi.hoisted(() => ({ byDate: {}, loading: true, fetching: false, error: null, refetch: vi.fn() }));
vi.mock('../../hooks', () => ({ useBookingCalendar: () => state }));

describe('booking calendar loading boundary', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        Object.assign(state, { byDate: {}, loading: true, fetching: false, error: null });
    });
    afterEach(async () => {
        // 언마운트 뒤에도 남는 Form.Item의 10ms 검증 콜백은 jsdom 정리 전에 실행한다.

        cleanup();
        try {
            await act(async () => { await vi.runOnlyPendingTimersAsync(); });
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });
    it('connects the booking label to its actual date button', () => {
        render(<Form name="booking-test"><Form.Item name="date" label="예약 날짜"><BookingCalendar storeId={12} /></Form.Item></Form>);
        const button = screen.getByLabelText('예약 날짜');
        expect(button.tagName).toBe('BUTTON');
        expect(button.id).toBe('booking-test_date');
    });
    it('keeps the trigger but never offers selectable dates while data is pending', () => {
        render(<Form><Form.Item name="date"><BookingCalendar storeId={12} /></Form.Item></Form>);
        fireEvent.click(screen.getByRole('button', { name: '날짜 선택' }));
        expect(screen.getByRole('status', { name: '예약 가능한 날짜를 불러오는 중' })).toHaveAttribute('aria-busy', 'true');
        expect(document.querySelector('button.reserve-cal-cell')).toBeNull();
        expect(screen.getByRole('button', { name: '다음 달' })).toBeInTheDocument();
    });
    it('모바일 예약 달력은 페이지 위치를 유지하고 중앙에 열려요', () => {
        render(<Form><Form.Item name="date"><BookingCalendar storeId={12} mobilePage /></Form.Item></Form>);
        fireEvent.click(screen.getByRole('button', { name: '날짜 선택' }));
        const dialog = screen.getByRole('dialog', { name: '예약 날짜 선택' });
        expect(dialog.closest('.ant-modal-root')).toHaveClass('reserve-cal-modal', 'reserve-modal-keep-page-layout');
        expect(dialog.closest('.ant-modal-wrap')).toHaveClass('ant-modal-centered');
    });

    it('silently disables out-of-period dates while retaining accessible reasons and closure labels', () => {
        const month = dayjs().startOf('month');
        const onChange = vi.fn();
        state.loading = false;
        ['PAST', 'TOO_FAR', 'CLOSED', 'OUT_OF_PERIOD', 'FULL', 'OPEN'].forEach((status, index) => {
            state.byDate[month.date(index + 1).format('YYYY-MM-DD')] = { status };
        });
        render(<Form initialValues={{ date: month }}><Form.Item name="date">
            <BookingCalendar storeId={12} onChange={onChange} />
        </Form.Item></Form>);
        fireEvent.click(document.querySelector('.reserve-cal-trigger'));
        const period = screen.getByRole('button', { name: `${month.format('M')}월 4일 예약 가능한 기간이 아니에요` });
        expect(period).toBeDisabled();
        expect(period).toHaveTextContent(/^4$/);
        expect(screen.queryByText('기간 밖')).not.toBeInTheDocument();
        for (const [day, reason] of [[3, '휴무'], [5, '마감']]) {
            const cell = screen.getByRole('button', { name: `${month.format('M')}월 ${day}일 ${reason}` });
            expect(cell).toBeDisabled();
            expect(cell).toHaveTextContent(reason);
        }
        fireEvent.click(period);
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: `${month.format('M')}월 6일`, exact: true }));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange.mock.calls[0][0].format('YYYY-MM-DD')).toBe(month.date(6).format('YYYY-MM-DD'));
    });
});
