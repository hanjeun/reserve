import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import StoreListingToolbar from './StoreListingToolbar';
import { finishModalClose } from '../../test/finishModalClose';

const props = {
    view: 'cards',
    onViewChange: vi.fn(),
    regionOpen: false,
    onRegionOpen: vi.fn(),
    domain: '',
    onApply: vi.fn(),
    sort: 'rating',
    sortOptions: [{ value: 'rating', label: '별점순' }],
};

async function applyFilters(trigger) {
    const dialog = screen.getByRole('dialog', { name: '필터' });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await finishModalClose(dialog);
    await waitFor(() => expect(trigger).toHaveFocus());
}

describe('StoreListingToolbar', () => {
    it('uses an icon-only region trigger and marks an applied region as active', () => {
        const { rerender } = render(<StoreListingToolbar {...props} />);
        const allRegion = screen.getByRole('button', { name: '지역 필터, 전체 지역' });
        expect(allRegion).toHaveTextContent('');
        expect(allRegion).not.toHaveClass('is-active');
        const filter = screen.getByRole('button', { name: '가게 목록 필터' });
        expect(filter).toHaveAttribute('aria-haspopup', 'dialog');
        expect(filter.querySelector('.anticon-filter')).toBeInTheDocument();
        expect(filter.querySelector('.anticon-sort-ascending')).toBeNull();

        rerender(<StoreListingToolbar {...props} region="서울" />);
        expect(screen.getByRole('button', { name: /지역 필터, 서울/ })).toHaveClass('is-active');
    });

    it('disables every query-changing control while the list is loading', () => {
        render(<StoreListingToolbar {...props} disabled />);
        expect(screen.getByRole('button', { name: '목록형 보기로 전환' })).toBeDisabled();
        expect(screen.getByRole('button', { name: '지역 필터, 전체 지역' })).toBeDisabled();
        expect(screen.getByRole('button', { name: '가게 목록 필터' })).toBeDisabled();
    });

    it('키보드로 정렬을 선택하면 실행 버튼으로 포커스가 돌아온다', async () => {
        const onApply = vi.fn();
        render(<StoreListingToolbar {...props} onApply={onApply}
            sortOptions={[...props.sortOptions, { value: 'reviewCount', label: '리뷰순' }]} />);
        const trigger = screen.getByRole('button', { name: '가게 목록 필터' });
        trigger.focus();
        fireEvent.click(trigger);
        const selected = await screen.findByRole('radio', { name: '별점순', checked: true });
        selected.focus();
        fireEvent.keyDown(selected, { key: 'ArrowRight' });
        const option = screen.getByRole('radio', { name: '리뷰순', checked: true });
        expect(option).toHaveFocus();
        expect(onApply).not.toHaveBeenCalled();
        await applyFilters(trigger);
        expect(onApply).toHaveBeenCalledExactlyOnceWith({ sort: 'reviewCount' }, { domain: '', sort: 'reviewCount' });
    });

    it('분야를 초기화하거나 다시 선택할 때 적용 후에만 아이콘과 선택 설명이 바뀐다', async () => {
        function DomainToolbar() {
            const [domain, setDomain] = useState('FOOD');
            return <StoreListingToolbar {...props} domain={domain} onApply={changes => setDomain(changes.domain)} />;
        }
        render(<DomainToolbar />);
        const trigger = screen.getByRole('button', { name: '가게 목록 필터' });
        expect(trigger).toHaveClass('is-active');
        expect(trigger).toHaveAttribute('aria-description', '서비스 분야 맛집 · 카페, 가게 정렬 별점순');
        trigger.focus();
        fireEvent.click(trigger);
        fireEvent.click(await screen.findByRole('button', { name: '초기화' }));
        expect(screen.getByRole('radio', { name: '전체 분야', checked: true })).toBeEnabled();
        expect(trigger).toHaveClass('is-active');
        await applyFilters(trigger);
        expect(trigger).not.toHaveClass('is-active');
        expect(trigger).toHaveAttribute('aria-description', '서비스 분야 전체 분야, 가게 정렬 별점순');
        fireEvent.click(trigger);
        fireEvent.click(await screen.findByRole('radio', { name: '맛집 · 카페' }));
        await applyFilters(trigger);
        expect(trigger).toHaveClass('is-active');
        expect(trigger).toHaveAttribute('aria-description', '서비스 분야 맛집 · 카페, 가게 정렬 별점순');
    });
});
