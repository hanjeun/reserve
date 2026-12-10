import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RollingFieldValue from '../RollingFieldValue';

const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock('../../../hooks/useReducedMotion', () => ({ default: () => preference.reduced }));

let animateDescriptor;
let animate;
beforeEach(() => {
    preference.reduced = false;
    animateDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    animate = vi.fn(() => ({ cancel: vi.fn(), playState: 'running', pending: false }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
});
afterEach(() => {
    cleanup();
    if (animateDescriptor) Object.defineProperty(HTMLElement.prototype, 'animate', animateDescriptor);
    else delete HTMLElement.prototype.animate;
});

describe('field replacement motion', () => {
    it('shows the first date immediately and rolls only a later date replacement', () => {
        const view = render(<RollingFieldValue>날짜 선택</RollingFieldValue>);
        view.rerender(<RollingFieldValue value={1}>10월 14일</RollingFieldValue>);
        expect(animate).not.toHaveBeenCalled();
        expect(view.container).toHaveTextContent('10월 14일');
        const surface = view.container.querySelector('.reserve-rolling-field-value');
        expect(surface).not.toHaveAttribute('data-rolling');

        view.rerender(<RollingFieldValue value={2}>10월 15일</RollingFieldValue>);
        expect(animate).toHaveBeenCalledTimes(1);
        const track = surface.querySelector('[aria-hidden="true"]');
        expect([...track.children].map(row => row.textContent)).toEqual(['10월 14일', '10월 15일']);
        expect(animate.mock.calls[0][0]).toEqual([{ transform: 'translateY(0%)' }, { transform: 'translateY(-100%)' }]);
        expect(surface).toHaveAttribute('data-rolling', 'true');
        expect(surface.firstElementChild).toHaveTextContent('10월 15일');
        act(() => animate.mock.results[0].value.onfinish());
        expect(surface).not.toHaveAttribute('data-rolling');
        expect(track).toBeEmptyDOMElement();
    });

    it('cancels a replacement on clear and treats the next choice as a new first value', () => {
        const view = render(<RollingFieldValue value="2026-10-14">10월 14일</RollingFieldValue>);
        view.rerender(<RollingFieldValue value="2026-10-15">10월 15일</RollingFieldValue>);
        const motions = animate.mock.results.map(result => result.value);
        view.rerender(<RollingFieldValue value="">날짜 선택</RollingFieldValue>);
        expect(motions.every(motion => motion.cancel.mock.calls.length === 1)).toBe(true);
        view.rerender(<RollingFieldValue value="2026-10-16">10월 16일</RollingFieldValue>);
        expect(animate).toHaveBeenCalledTimes(1);
        expect(view.container.querySelector('[aria-hidden="true"]')).toHaveTextContent('');
    });

    it('keeps zero as an existing value and reverses motion when a number decreases', () => {
        const view = render(<RollingFieldValue value={0}>0명</RollingFieldValue>);
        view.rerender(<RollingFieldValue value={1}>1명</RollingFieldValue>);
        act(() => animate.mock.results[0].value.onfinish());
        view.rerender(<RollingFieldValue value={0}>0명</RollingFieldValue>);
        expect(animate).toHaveBeenCalledTimes(2);
        expect(animate.mock.calls[1][0]).toEqual([{ transform: 'translateY(-100%)' }, { transform: 'translateY(0%)' }]);
    });

    it('keeps modal-close timing for replacements and skips all motion with reduced motion', () => {
        const view = render(<RollingFieldValue value={1} modalOpen>10월 14일</RollingFieldValue>);
        view.rerender(<RollingFieldValue value={2}>10월 15일</RollingFieldValue>);
        expect(animate.mock.calls[0][1]).toMatchObject({ duration: 560, delay: 200 });
        preference.reduced = true;
        view.rerender(<RollingFieldValue value={3}>10월 16일</RollingFieldValue>);
        expect(animate).toHaveBeenCalledTimes(1);
        expect(view.container).toHaveTextContent('10월 16일');
    });

    it('keeps both visible rows at their interpolated positions on a quick second selection', () => {
        const field = text => <RollingFieldValue value={text}>{text}</RollingFieldValue>;
        const view = render(field('처음'));
        view.rerender(field('다음'));
        const first = animate.mock.results[0].value;
        first.effect = { getComputedTiming: () => ({ progress: 0.45 }) };
        const finishFirst = first.onfinish;
        view.rerender(field('마지막'));
        const surface = view.container.firstElementChild;
        expect(first.cancel).toHaveBeenCalledOnce();
        expect([...surface.lastElementChild.children].map(row => row.textContent)).toEqual(['처음', '다음', '마지막']);
        expect(animate.mock.calls[1][0]).toEqual([{ transform: 'translateY(-45%)' }, { transform: 'translateY(-200%)' }]);
        act(() => finishFirst());
        expect(surface).toHaveAttribute('data-rolling', 'true');
        expect(surface.firstElementChild).toHaveTextContent('마지막');
    });

    it('rolls through the intermediate digits and wraps a seconds tens place at five', () => {
        const digit = value => <RollingFieldValue value={value} direction="down" digitCount={6}>{value}</RollingFieldValue>;
        const view = render(digit(2));
        view.rerender(digit(5));
        const surface = view.container.firstElementChild;
        expect([...surface.lastElementChild.children].map(row => row.textContent)).toEqual(['5', '0', '1', '2']);
        expect(animate.mock.calls[0][0]).toEqual([{ transform: 'translateY(-300%)' }, { transform: 'translateY(0%)' }]);
        expect(surface.firstElementChild).toHaveTextContent('5');
    });
});
