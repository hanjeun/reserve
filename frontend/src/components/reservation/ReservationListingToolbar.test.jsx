import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReservationListingToolbar from './ReservationListingToolbar';

describe('ReservationListingToolbar', () => {
    it('보기 버튼과 건수를 유지하고 상태와 정렬을 한 번에 적용해요', async () => {
        const apply = vi.fn();
        const changeView = vi.fn();
        render(
            <ReservationListingToolbar
                view="list"
                onViewChange={changeView}
                status="ALL"
                onApply={apply}
                statusOptions={[{ value: 'ALL', label: '전체 상태' }, { value: 'PENDING', label: '승인 대기' }]}
                sort="recent"
                sortOptions={[{ value: 'recent', label: '최신 예약순' }, { value: 'oldest', label: '오래된 예약순' }]}
                count={1}
                disabled={false}
            />,
        );

        const trigger = screen.getByRole('button', { name: '예약 목록 필터' });
        expect(trigger.querySelector('svg')).not.toBeNull();
        expect(screen.getAllByRole('button')).toHaveLength(2);
        expect(screen.getByText('1건')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '사진형 보기로 전환' }));
        expect(changeView).toHaveBeenCalledExactlyOnceWith('cards');
        fireEvent.click(trigger);
        const status = within(await screen.findByRole('radiogroup', { name: '예약 상태' }));
        const sort = within(screen.getByRole('radiogroup', { name: '예약 정렬' }));
        expect(status.getByRole('radio', { name: '전체 상태' })).toBeChecked();
        expect(sort.getByRole('radio', { name: '최신 예약순' })).toBeChecked();
        fireEvent.click(status.getByRole('radio', { name: '승인 대기' }));
        fireEvent.click(sort.getByRole('radio', { name: '오래된 예약순' }));
        expect(apply).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        const values = { status: 'PENDING', sort: 'oldest' };
        expect(apply).toHaveBeenCalledExactlyOnceWith(values, values);
    });

    it('locks the view and menus together while reservation data is loading', () => {
        render(
            <ReservationListingToolbar
                view="cards" onViewChange={vi.fn()}
                status="ALL" onApply={vi.fn()}
                statusOptions={[{ value: 'ALL', label: '전체 상태' }]}
                sort="recent"
                sortOptions={[{ value: 'recent', label: '최신 예약순' }]}
                disabled
            />,
        );
        expect(screen.getByRole('button', { name: '목록형 보기로 전환' })).toBeDisabled();
        expect(screen.getByRole('button', { name: '예약 목록 필터' })).toBeDisabled();
    });

    it('shows why only the store filter is temporarily unavailable', async () => {
        render(
            <ReservationListingToolbar
                view="list" onViewChange={vi.fn()}
                store="ALL" onApply={vi.fn()}
                storeOptions={[{ value: 'ALL', label: '전체 가게' }]}
                storeDisabled storeLoading
                status="ALL"
                statusOptions={[{ value: 'ALL', label: '전체 상태' }]}
                sort="recent"
                sortOptions={[{ value: 'recent', label: '최신 예약순' }]}
                disabled={false}
            />,
        );

        const trigger = screen.getByRole('button', { name: '예약 목록 필터' });
        expect(trigger).toBeEnabled();
        expect(trigger).toHaveAttribute('aria-busy', 'true');
        fireEvent.click(trigger);
        const storeFilter = await screen.findByRole('radiogroup', { name: '가게 필터' });
        expect(within(storeFilter).getByRole('radio', { name: '전체 가게' })).toBeDisabled();
        expect(storeFilter.closest('section')).toHaveAttribute('aria-busy', 'true');
        expect(storeFilter.closest('section').querySelector('.reserve-arc-spinner')).not.toBeNull();
        expect(screen.getByRole('radio', { name: '전체 상태' })).toBeEnabled();
        expect(screen.getByRole('radio', { name: '최신 예약순' })).toBeEnabled();
    });
});
