import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import OwnedStoresSkeleton from './OwnedStoresSkeleton';

describe.each([
    [true, 1, '내 공간을'],
    [false, 4, '내 가게를'],
])('관리 목록 골격 (personal=%s)', (personal, count, subject) => {
    it('카드에 하트 없이 하단 관리 도구 두 자리를 표시해요', () => {
        const { container } = render(<OwnedStoresSkeleton view="cards" personal={personal} />);
        expect(screen.getByRole('status', { name: subject + ' 불러오는 중' })).toBeInTheDocument();
        const cards = container.querySelectorAll('.rsv-mystore-grid .reserve-store-card-skeleton-info');
        expect(cards).toHaveLength(count);
        for (const card of cards) {
            expect(card.querySelector('.reserve-store-card-favorite')).toBeNull();
            expect(card.nextElementSibling.querySelectorAll('.reserve-skeleton-block')).toHaveLength(2);
        }
        expect(container.querySelector('button, a')).toBeNull();
    });

    it('목록은 관리 행에 하트 대신 수정과 삭제 도구의 자리를 표시해요', () => {
        const { container } = render(<OwnedStoresSkeleton view="list" personal={personal} />);
        const rows = container.querySelectorAll('.reserve-mystore-list-rows .reserve-mystore-list-row');
        expect(rows).toHaveLength(count);
        for (const row of rows) {
            expect(row).toHaveAttribute('aria-hidden', 'true');
            expect(row.querySelector('.reserve-store-list-row-favorite')).toBeNull();
            expect(row.querySelectorAll('.reserve-list-row-actions .reserve-icon-tool--skeleton')).toHaveLength(2);
        }
        expect(container.querySelector('button, a')).toBeNull();
    });
});
