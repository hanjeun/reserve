import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishModalClose } from '../../test/finishModalClose';
import ListFilter from './ListFilter';

const store = {
    key: 'store', ariaLabel: '가게', value: 0,
    options: [{ value: 0, label: '전체' }, { value: 1, label: '휴업', disabled: true }, { value: 2, label: '공방' }],
};
const order = {
    key: 'sort', ariaLabel: '정렬', value: 'new', defaultValue: 'new',
    options: [{ value: 'old', label: '오래된 순' }, { value: 'new', label: '최신순' }],
};

function viewport(mobile, reduced = false) {
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
        matches: (mobile && query === '(max-width: 575px)') || (reduced && query === '(prefers-reduced-motion: reduce)'),
        media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
}

const trigger = () => screen.getByRole('button', { name: '목록 필터' });
const choice = name => screen.getByRole('radio', { name });
const action = name => screen.getByRole('button', { name });

describe('목록 필터', () => {
    it('긴 가게 이름도 내용 폭에 맞게 배치하고 적용할 때만 변경해요', () => {
        const onChange = vi.fn();
        const options = [{ value: 0, label: '모던 필라테스 스튜디오' }, { value: 1, label: '청담 헤어살롱' }];
        render(<ListFilter selects={[{ ...store, fitContent: true, options, onChange }]} />);
        fireEvent.click(trigger());
        const group = screen.getByRole('radiogroup', { name: '가게' });
        expect(group).toHaveStyle({ display: 'flex', flexWrap: 'wrap' });
        expect(group).toHaveClass('reserve-list-filter-fit');
        fireEvent.click(choice('청담 헤어살롱'));
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(action('적용'));
        expect(onChange).toHaveBeenCalledWith(1);
    });

    afterEach(() => vi.restoreAllMocks());

    it.each([true, false])('화면에 맞는 모션을 끝까지 유지하고 원래 도구로 돌아와요 (휴대폰 %s)', async mobile => {
        viewport(mobile);
        const user = userEvent.setup();
        const onApply = vi.fn();
        render(<ListFilter selects={[store, order]} onApply={onApply} />);
        const tool = trigger();
        await user.click(tool);
        const dialog = screen.getByRole('dialog', { name: '필터' });
        expect(dialog.closest('.ant-modal-root')).toHaveClass('reserve-modal-keep-page-layout');
        const motion = mobile ? 'reserve-modal-sheet-motion' : 'reserve-modal-fade';
        await waitFor(() => expect(dialog.className).toContain(motion));
        expect(tool).toHaveAttribute('aria-expanded', 'true');
        expect(within(dialog).getAllByRole('radiogroup')).toHaveLength(2);
        expect(choice('휴업')).toBeDisabled();
        fireEvent.keyDown(choice('전체'), { key: 'ArrowRight' });
        expect(choice('공방')).toHaveFocus();
        expect(choice('공방')).toBeChecked();
        await user.click(choice('오래된 순'));
        expect(tool).not.toHaveClass('is-active');
        expect(onApply).not.toHaveBeenCalled();
        await user.click(action('적용'));
        expect(onApply).toHaveBeenCalledTimes(1);
        expect(onApply).toHaveBeenCalledWith({ store: 2, sort: 'old' }, { store: 2, sort: 'old' });
        expect(tool).toHaveAttribute('aria-expanded', 'false');
        await finishModalClose(dialog);
        await waitFor(() => expect(tool).toHaveFocus());
    });

    it.each([true, false])('재선택은 해당 그룹만 되돌리고 취소하면 적용한 값이 남아요 (휴대폰 %s)', async mobile => {
        viewport(mobile);
        const user = userEvent.setup();
        const onApply = vi.fn();
        render(<ListFilter selects={[{ ...store, value: 2 }, { ...order, value: 'old' }]} onApply={onApply} />);
        const tool = trigger();
        await user.click(tool);
        const dialog = screen.getByRole('dialog', { name: '필터' });
        expect(within(dialog).getAllByRole('radio', { checked: true })).toEqual([choice('공방'), choice('오래된 순')]);
        expect(choice('공방').querySelector('svg')).toBeNull();
        expect(choice('공방')).toHaveClass('reserve-segmented-btn--active');
        await user.click(choice('공방'));
        expect(choice('전체')).toBeChecked();
        expect(choice('공방')).not.toBeChecked();
        expect(choice('공방')).not.toHaveClass('reserve-segmented-btn--active');
        expect(choice('전체')).toHaveClass('reserve-segmented-btn--active');
        expect(choice('전체').querySelector('svg')).toBeNull();
        expect(choice('오래된 순')).toBeChecked();
        expect(tool).toHaveTextContent('2');
        await user.click(action('취소'));
        await finishModalClose(dialog);
        await user.click(tool);
        expect(choice('공방')).toBeChecked();
        await user.click(choice('오래된 순'));
        expect(choice('최신순')).toBeChecked();
        expect(choice('공방')).toBeChecked();
        expect(onApply).not.toHaveBeenCalled();
        await user.click(action('적용'));
        expect(onApply).toHaveBeenCalledExactlyOnceWith({ sort: 'new' }, { store: 2, sort: 'new' });
    });

    it('방향키로 이동한 선택도 다시 누르면 기본값이 되고 바뀐 조건이 없으면 조회하지 않아요', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<ListFilter selects={[{ ...store, onChange }]} />);
        await user.click(trigger());
        choice('전체').focus();
        await user.keyboard('{ArrowRight}{End}');
        expect(choice('공방')).toHaveFocus();
        expect(choice('공방')).toBeChecked();
        await user.keyboard('{Enter}');
        expect(choice('전체')).toBeChecked();
        expect(choice('전체')).toHaveAttribute('tabindex', '0');
        await user.click(choice('전체'));
        expect(choice('전체')).toBeChecked();
        expect(action('초기화')).toBeDisabled();
        await user.click(action('적용'));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('기본값을 선택할 수 없으면 재선택해도 유효한 임시 선택이 남아요', () => {
        const onChange = vi.fn();
        render(<ListFilter selects={[{ ...store, defaultValue: 1, onChange }]} />);
        fireEvent.click(trigger());
        fireEvent.click(choice('공방'));
        fireEvent.click(choice('공방'));
        expect(choice('공방')).toBeChecked();
        expect(action('초기화')).toBeDisabled();
        fireEvent.click(action('적용'));
        expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
    });

    it('초기화도 적용 전까지 임시 상태로 두고 취소와 Escape로 되돌려요', async () => {
        viewport(true, true);
        const user = userEvent.setup();
        const onApply = vi.fn();
        render(<ListFilter selects={[{ ...store, value: 2 }, { ...order, value: 'old' }]} onApply={onApply} />);
        const tool = trigger();
        expect(tool).toHaveTextContent('2');
        expect(tool).toHaveAttribute('aria-description', '가게 공방, 정렬 오래된 순');
        for (const cancel of ['취소', 'Escape', '적용']) {
            await user.click(tool);
            expect(choice('공방')).toBeChecked();
            expect(choice('오래된 순')).toBeChecked();
            await user.click(action('초기화'));
            expect(choice('전체')).toBeChecked();
            expect(choice('최신순')).toBeChecked();
            expect(action('초기화')).toBeDisabled();
            expect(onApply).not.toHaveBeenCalled();
            if (cancel === 'Escape') await user.keyboard('{Escape}');
            else await user.click(action(cancel));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        }
        expect(onApply).toHaveBeenCalledTimes(1);
        expect(onApply).toHaveBeenCalledWith({ store: 0, sort: 'new' }, { store: 0, sort: 'new' });
    });

    it('선택지가 회수되면 임시 선택을 적용하지 않고 외부 변경을 보존해요', () => {
        const onApply = vi.fn();
        const { rerender } = render(<ListFilter selects={[store, order]} onApply={onApply} />);
        fireEvent.click(trigger());
        fireEvent.click(choice('공방'));
        rerender(<ListFilter selects={[{ ...store, options: store.options.slice(0, 1) }, { ...order, value: 'old' }]} onApply={onApply} />);
        expect(choice('전체')).toBeChecked();
        expect(choice('오래된 순')).toBeChecked();
        fireEvent.click(action('적용'));
        expect(onApply).not.toHaveBeenCalled();
    });

    it('조회 중인 조건과 잠긴 조건을 건드리지 않고 편집한 조건만 전달해요', () => {
        const onApply = vi.fn();
        const extra = vi.fn();
        const fields = [{ ...store, loading: true, icon: <span data-testid="store-icon" />,
            extra: <button onClick={extra}>가게 더 보기</button> }, order];
        render(<ListFilter selects={fields} onApply={onApply} />);
        expect(trigger()).toHaveAttribute('aria-busy', 'true');
        fireEvent.click(trigger());
        expect(screen.getByTestId('store-icon')).toBeInTheDocument();
        expect(choice('공방')).toBeDisabled();
        fireEvent.click(action('가게 더 보기'));
        expect(extra).toHaveBeenCalledTimes(1);
        fireEvent.click(choice('오래된 순'));
        fireEvent.click(action('적용'));
        expect(onApply).toHaveBeenCalledWith({ sort: 'old' }, { store: 0, sort: 'old' });
    });

    it('단일 조건의 콜백과 비활성 상태를 유지해요', () => {
        const onChange = vi.fn();
        const { rerender } = render(<ListFilter selects={[{ ...store, disabled: true, onChange }]} />);
        expect(trigger()).toBeDisabled();
        rerender(<ListFilter selects={[{ ...store, onChange }]} />);
        fireEvent.click(trigger());
        fireEvent.click(choice('공방'));
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(action('적용'));
        expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
    });
});
