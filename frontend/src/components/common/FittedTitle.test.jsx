import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import FittedTitle from './FittedTitle';

it('일반 글자 크기로 두 줄에 담기지 않을 때만 줄이고 넓어지면 복원해요', () => {
    const name = '주말에도 운영하는 아주 긴 이름의 필라테스 스튜디오';
    let width = 210;
    const measuredWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => width < 180 ? 60 : 40);
    const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({ lineHeight: '20px' });
    vi.stubGlobal('ResizeObserver', undefined);
    try {
        render(<FittedTitle>{name}</FittedTitle>);
        const title = screen.getByText(name);
        expect(title).not.toHaveAttribute('data-title-compact');
        width = 140;
        fireEvent(window, new Event('resize'));
        expect(title).toHaveAttribute('data-title-compact');
        expect(title).toHaveTextContent(name);
        width = 220;
        fireEvent(window, new Event('resize'));
        expect(title).not.toHaveAttribute('data-title-compact');
        expect(title).not.toHaveAttribute('data-title-measuring');
    } finally {
        vi.unstubAllGlobals();
        measuredWidth.mockRestore();
        height.mockRestore();
        style.mockRestore();
    }
});
