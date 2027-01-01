import { useState } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useModalScrollLock from '../../hooks/useModalScrollLock';
import ResponsiveModal from './ResponsiveModal';

const Harness = () => {
    const [open, setOpen] = useState(false);
    return <>
        <button onClick={() => setOpen(true)}>상세 열기</button>
        <ResponsiveModal open={open} title="예약 상세" footer={null} onCancel={() => setOpen(false)}
            styles={{ wrapper: { position: 'fixed' } }}>
            <input aria-label="메모" />
            <button onClick={() => setOpen(false)}>완료</button>
        </ResponsiveModal>
    </>;
};

describe('ResponsiveModal focus and viewport boundary', () => {
    beforeEach(() => {
        vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
            matches: query === '(max-width: 575px)' || query === '(prefers-reduced-motion: reduce)', media: query,
            addEventListener: vi.fn(), removeEventListener: vi.fn(),
        }));
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            width: 300, height: 600, top: 0, left: 0, right: 300, bottom: 600,
        });
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('focuses the title, keeps Tab and Shift+Tab inside, then restores the trigger', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        const trigger = screen.getByRole('button', { name: '상세 열기' });
        await user.click(trigger);
        const title = screen.getByText('예약 상세');
        await waitFor(() => expect(title).toHaveFocus());
        expect(screen.getByRole('button', { name: 'Close' })).not.toHaveFocus();
        await user.tab();
        expect(screen.getByRole('textbox', { name: '메모' })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('button', { name: '완료' })).toHaveFocus();
        await user.tab();
        // user-event의 body 포커스 이동은 브라우저 focusin을 발생시키지 않는다.
        fireEvent.focusIn(document.body);
        expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
        await user.tab({ shift: true });
        expect(screen.getByRole('button', { name: '완료' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: '완료' }));
        await waitFor(() => expect(trigger).toHaveFocus());
        await user.click(trigger);
        await waitFor(() => expect(screen.getByText('예약 상세')).toHaveFocus());
    });

    it('forwards close callbacks and form mask policy while retaining user input focus', async () => {
        const user = userEvent.setup();
        const onCancel = vi.fn();
        const afterOpenChange = vi.fn();
        render(<ResponsiveModal open title="메일 작성" mobileSize="form" mask={{ closable: false }}
            footer={null} onCancel={onCancel} afterOpenChange={afterOpenChange}>
            <input aria-label="받는 사람" />
        </ResponsiveModal>);
        const input = screen.getByRole('textbox', { name: '받는 사람' });
        await waitFor(() => expect(afterOpenChange).toHaveBeenCalledWith(true));
        await user.click(input);
        expect(input).toHaveFocus();
        const wrapper = screen.getByRole('dialog').closest('.ant-modal-wrap');
        fireEvent.mouseDown(wrapper);
        fireEvent.click(wrapper);
        expect(onCancel).not.toHaveBeenCalled();
        fireEvent.keyDown(input, { key: 'Escape', keyCode: 27 });
        expect(onCancel).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(afterOpenChange).toHaveBeenCalledWith(true));
        expect(input).toHaveFocus();
    });

    it('fits a form to the visible keyboard viewport and removes listeners on close', async () => {
        const viewport = new EventTarget();
        viewport.height = 760;
        viewport.offsetTop = 0;
        const removeListener = vi.spyOn(viewport, 'removeEventListener');
        vi.stubGlobal('visualViewport', viewport);
        const view = render(<ResponsiveModal open title="문의 작성" mobileSize="form" footer={null} />);
        const root = screen.getByRole('dialog').closest('.ant-modal-root');
        await waitFor(() => expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe('760px'));
        viewport.height = 360;
        viewport.offsetTop = 180;
        act(() => viewport.dispatchEvent(new Event('resize')));
        await waitFor(() => expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe('360px'));
        expect(root.style.getPropertyValue('--reserve-modal-viewport-top')).toBe('180px');
        view.rerender(<ResponsiveModal open={false} title="문의 작성" mobileSize="form" footer={null} />);
        expect(removeListener).toHaveBeenCalledWith('resize', expect.any(Function));
        expect(removeListener).toHaveBeenCalledWith('scroll', expect.any(Function));
        expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe('');
    });

    it('iOS 시트는 배경을 고정 위치로 바꾸지 않고 브라우저 바와 키보드 이동을 따라간다', async () => {
        vi.stubGlobal('CSS', { ...globalThis.CSS, supports: property => property === '-webkit-touch-callout' });
        const viewport = Object.assign(new EventTarget(), { height: 688, offsetTop: 0 });
        vi.stubGlobal('visualViewport', viewport);
        const view = render(<ResponsiveModal open title="예약 상세" footer={null} />);
        const dialog = screen.getByRole('dialog');
        vi.spyOn(dialog, 'getClientRects').mockReturnValue([dialog.getBoundingClientRect()]);
        const root = dialog.closest('.ant-modal-root');
        const height = () => root.style.getPropertyValue('--reserve-modal-viewport-height');
        const top = () => root.style.getPropertyValue('--reserve-modal-viewport-top');
        const lock = renderHook(useModalScrollLock);
        expect(document.documentElement.dataset.reserveModalOpen).toBe('true');
        expect(document.body.style.position).not.toBe('fixed');
        expect(document.head.querySelector('style[rc-util-key^="rc-util-locker-"]')).toBeNull();
        expect(root.querySelector('.ant-modal-mask')).toBeInTheDocument();
        await waitFor(() => expect(height()).toBe('688px'));
        Object.assign(viewport, { height: 778, offsetTop: -22 });
        act(() => viewport.dispatchEvent(new Event('scrollend')));
        await waitFor(() => expect([height(), top()]).toEqual(['778px', '-22px']));
        Object.assign(viewport, { height: 370, offsetTop: 150 });
        act(() => viewport.dispatchEvent(new Event('resize')));
        await waitFor(() => expect([height(), top()]).toEqual(['370px', '150px']));
        viewport.height = 0;
        act(() => viewport.dispatchEvent(new Event('resize')));
        await waitFor(() => expect([height(), top()]).toEqual(['', '']));
        view.unmount();
        await waitFor(() => expect(document.documentElement.dataset.reserveModalOpen).toBeUndefined());
        lock.unmount();
    });

    it('사진 선택 후 마지막 resize가 빠져도 바가 접힌 높이를 복구하고 확대 중에는 유지해요', async () => {
        const viewport = Object.assign(new EventTarget(), { height: 688, offsetTop: 0, scale: 1 });
        vi.stubGlobal('visualViewport', viewport);
        render(<ResponsiveModal open title="문의하기" mobileSize="form" footer={null}>
            <input type="file" aria-label="사진" />
        </ResponsiveModal>);
        const root = screen.getByRole('dialog').closest('.ant-modal-root');
        const size = () => ['height', 'top'].map(key => root.style.getPropertyValue(`--reserve-modal-viewport-${key}`));
        await waitFor(() => expect(size()).toEqual(['688px', '0px']));
        fireEvent.change(screen.getByLabelText('사진'));
        await new Promise(resolve => requestAnimationFrame(resolve));
        Object.assign(viewport, { height: 778, offsetTop: -22 });
        await waitFor(() => expect(size()).toEqual(['778px', '-22px']));
        Object.assign(viewport, { height: 389, scale: 2 });
        viewport.dispatchEvent(new Event('resize'));
        await new Promise(resolve => requestAnimationFrame(resolve));
        expect(size()).toEqual(['778px', '-22px']);
        Object.assign(viewport, { height: 700, scale: 1, offsetTop: 0 });
        fireEvent(window, new Event('pageshow'));
        await waitFor(() => expect(size()).toEqual(['700px', '0px']));
    });

    it('keeps an opted-out decision modal centered and honors its explicit motion', async () => {
        render(<ResponsiveModal open title="신고 처리 확인" mobileSheet={false}
            centered transitionName="" footer={null} />);
        const dialog = screen.getByRole('dialog');
        expect(dialog.closest('.ant-modal-root')).not.toHaveClass('reserve-modal-sheet-root');
        expect(dialog.closest('.ant-modal-wrap')).toHaveClass('ant-modal-centered');
        await waitFor(() => expect(screen.getByText('신고 처리 확인')).toHaveFocus());
    });

    it('tracks the visible mobile viewport for a centered notice until it closes', async () => {
        const viewport = Object.assign(new EventTarget(), { height: 760, offsetTop: 0 });
        vi.stubGlobal('visualViewport', viewport);
        const props = { title: '로그인 유지', centered: true, mobileSheet: false, keepPageLayout: true,
            footer: null, transitionName: '', maskTransitionName: '' };
        const { rerender } = render(<ResponsiveModal {...props} open />);
        const root = screen.getByRole('dialog').closest('.ant-modal-root');
        expect(root).toHaveClass('reserve-modal-keep-page-layout');
        expect(root.querySelector('.ant-modal-wrap')).toHaveClass('ant-modal-centered');
        expect(root.querySelector('.ant-modal-mask')).toBeInTheDocument();
        await waitFor(() => expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe('760px'));
        Object.assign(viewport, { height: 690, offsetTop: 22 });
        act(() => viewport.dispatchEvent(new Event('resize')));
        await waitFor(() => expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe('690px'));
        expect(root.style.getPropertyValue('--reserve-modal-viewport-top')).toBe('22px');
        rerender(<ResponsiveModal {...props} open={false} />);
        await waitFor(() => expect(root.style.getPropertyValue('--reserve-modal-viewport-height')).toBe(''));
    });
});
