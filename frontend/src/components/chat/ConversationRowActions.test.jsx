import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp, ConfigProvider } from 'antd';
import { expect, it, vi } from 'vitest';
import ConversationRowActions from './ConversationRowActions';

function setup(props = {}) {
    const onVisibilityChange = vi.fn().mockResolvedValue(undefined);
    const onSelect = vi.fn();
    render(<ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp><ConversationRowActions title="가게 문의" onVisibilityChange={onVisibilityChange} {...props}>
            <button className="reserve-messenger-row" onClick={onSelect}>대화 열기</button>
        </ConversationRowActions></AntApp>
    </ConfigProvider>);
    const row = screen.getByRole('button', { name: '대화 열기' });
    const root = row.closest('.reserve-messenger-row-actions');
    Object.defineProperty(root, 'clientWidth', { value: 360 });
    return { row, root, onSelect, onVisibilityChange };
}
function pointer(target, type, x, y, extra = {}) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.entries({ pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, ...extra })
        .forEach(([key, value]) => Object.defineProperty(event, key, { value }));
    return fireEvent(target, event);
}

it.each([['touch', -70, 'left'], ['touch', 70, 'right'], ['mouse', -70, 'left'], ['mouse', 70, 'right']])(
    'reveals the matching action after a %s drag of %s', async (pointerType, distance, side) => {
        const onLeave = vi.fn();
        const { row, root, onSelect, onVisibilityChange } = setup({ onLeave });
        pointer(row, 'pointerdown', 150, 100, { pointerType, button: 0 });
        pointer(row, 'pointermove', 150 + distance, 101, { pointerType });
        if (pointerType === 'touch') pointer(row, 'lostpointercapture', 150 + distance, 101);
        expect(root).toHaveAttribute('data-dragging', 'true');
        expect(root.style.getPropertyValue('--reserve-messenger-row-drag-offset')).toBe(`${distance}px`);
        expect(screen.queryByRole('button', { name: '가게 문의 숨기기' })).not.toBeInTheDocument();
        pointer(root, 'pointerup', 150 + distance, 101, { pointerType });
        fireEvent.click(row, { detail: 1 });
        expect(root).toHaveAttribute('data-reveal', side);
        expect(root).not.toHaveAttribute('data-dragging');
        expect(onSelect).not.toHaveBeenCalled();
        expect(onVisibilityChange).not.toHaveBeenCalled();
        expect(onLeave).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: side === 'left' ? '가게 문의 숨기기' : '가게 문의 채팅방 나가기' })).toBeVisible();
        expect(screen.queryByRole('button', { name: side === 'left' ? '가게 문의 채팅방 나가기' : '가게 문의 숨기기' })).toBeNull();
        if (side === 'left') {
            fireEvent.click(screen.getByRole('button', { name: '가게 문의 숨기기' }));
            await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledExactlyOnceWith(true));
        }
    });

it.each([[-1, 'left'], [1, 'right']])('caps a long drag on the %s side without revealing the opposite action', (direction, side) => {
    const { row, root } = setup({ onLeave: vi.fn() });
    pointer(row, 'pointerdown', 150, 100);
    pointer(row, 'pointermove', 150 + direction * 70, 100);
    pointer(root, 'pointerup', 150 + direction * 70, 100);
    expect(root).toHaveAttribute('data-reveal', side);

    pointer(row, 'pointerdown', 150, 100);
    pointer(row, 'pointermove', 150 + direction * 245, 100);
    expect(root.style.getPropertyValue('--reserve-messenger-row-drag-offset')).toBe(`${direction * 96}px`);
    expect(screen.queryByRole('dialog')).toBeNull();

    pointer(row, 'pointermove', 150 - direction * 245, 100);
    expect(root.style.getPropertyValue('--reserve-messenger-row-drag-offset')).toBe('0px');
    expect(root).not.toHaveAttribute('data-reveal');
    pointer(root, 'pointerup', 150 - direction * 245, 100);
    expect(root).not.toHaveAttribute('data-reveal');
});

it.each([false, true])('opens confirmation at the row edge when leave is already exposed: %s', async revealed => {
    const onLeave = vi.fn();
    const { row, root } = setup({ onLeave });
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 100, right: 460, width: 360 });
    if (revealed) {
        pointer(row, 'pointerdown', 150, 100);
        pointer(row, 'pointermove', 220, 100);
        pointer(root, 'pointerup', 220, 100);
        expect(root).toHaveAttribute('data-reveal', 'right');
    }

    const startX = revealed ? 360 : 300;
    pointer(row, 'pointerdown', startX, 100);
    pointer(row, 'pointermove', startX + 40, 100);
    expect(screen.queryByRole('dialog')).toBeNull();
    pointer(root, 'pointerup', 456, 100);

    await waitFor(() => expect(screen.getByRole('dialog', { name: '채팅방에서 나갈까요?' })).toBeVisible());
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onLeave).not.toHaveBeenCalled();
});

it.each([[-1, '내용 삭제', '삭제'], [1, '채팅방 나가기', '나가기']])(
    'requires confirmation after a short AI row swipe (%s)', async (direction, label, submit) => {
        const onClear = vi.fn(), onLeave = vi.fn();
        const { row, root, onSelect } = setup({ title: 'AI 도우미', onClear, onLeave });
        pointer(row, 'pointerdown', 160, 100);
        pointer(row, 'pointermove', 160 + direction * 70, 100);
        pointer(root, 'pointerup', 160 + direction * 70, 100);
        fireEvent.click(screen.getByRole('button', { name: 'AI 도우미 ' + label }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('이 브라우저에서');
        expect(onSelect).not.toHaveBeenCalled();
        expect(onClear).not.toHaveBeenCalled();
        expect(onLeave).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: submit }));
        await waitFor(() => expect(direction < 0 ? onClear : onLeave).toHaveBeenCalledOnce());
        expect(direction < 0 ? onLeave : onClear).not.toHaveBeenCalled();
    });

it.each([[245, '채팅방에서 나갈까요?', '나가기'], [-245, '대화를 목록에서 숨길까요?', '숨기기']])(
    'requires an explicit decision after a full swipe of %s', async (distance, heading, label) => {
        const onLeave = vi.fn().mockResolvedValue(undefined);
        const { row, root, onVisibilityChange } = setup({ onLeave });
        const drag = () => {
            pointer(row, 'pointerdown', 275, 100);
            pointer(row, 'pointermove', 275 + distance, 100);
            expect(root.style.getPropertyValue('--reserve-messenger-row-drag-offset')).toBe(`${Math.sign(distance) * 96}px`);
            expect(screen.queryByRole('dialog')).toBeNull();
            pointer(root, 'pointerup', 275 + distance, 100);
        };
        drag();
        await waitFor(() => expect(screen.getByRole('dialog', { name: heading })).toBeVisible());
        expect(onLeave).not.toHaveBeenCalled();
        expect(onVisibilityChange).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '취소' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(onLeave).not.toHaveBeenCalled();
        expect(onVisibilityChange).not.toHaveBeenCalled();
        drag();
        fireEvent.click(await screen.findByRole('button', { name: label, exact: true }));
        await waitFor(() => expect(distance > 0 ? onLeave : onVisibilityChange).toHaveBeenCalledOnce());
    });

it('keeps the system notification action on the visibility side', () => {
    const { row, root } = setup();
    pointer(row, 'pointerdown', 70, 100);
    pointer(row, 'pointermove', 315, 100);
    pointer(root, 'pointerup', 315, 100);
    expect(root).not.toHaveAttribute('data-reveal');
    expect(screen.queryByRole('button', { name: /나가기/ })).toBeNull();
});

it.each(['touch', 'mouse'])('leaves vertical %s movement alone and keeps a click available', pointerType => {
    const { row, root, onSelect, onVisibilityChange } = setup();
    pointer(row, 'pointerdown', 150, 100, { pointerType, button: 0 });
    expect(pointer(row, 'pointermove', 153, 150, { pointerType })).toBe(true);
    pointer(row, 'pointermove', 230, 170, { pointerType });
    pointer(row, 'pointerup', 230, 170, { pointerType });
    fireEvent.click(row, { detail: 1 });
    expect(root).not.toHaveAttribute('data-reveal');
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onVisibilityChange).not.toHaveBeenCalled();
});

it.each(['pointercancel', 'lostpointercapture', 'second pointer'])('cancels a revealed gesture after %s without changing data', kind => {
    const { row, root, onVisibilityChange } = setup();
    pointer(row, 'pointerdown', 150, 100);
    pointer(row, 'pointermove', 60, 100);
    if (kind !== 'second pointer') pointer(root, kind, 60, 100);
    else pointer(row, 'pointerdown', 190, 120, { pointerId: 2, isPrimary: false });
    pointer(row, 'pointerup', 60, 100);
    expect(root).not.toHaveAttribute('data-reveal');
    expect(onVisibilityChange).not.toHaveBeenCalled();
});

it('keeps an empty AI row closed on a left swipe or shortcut but still allows leaving', async () => {
    const onClear = vi.fn(), onLeave = vi.fn();
    const { row, root, onSelect, onVisibilityChange } = setup({ onClear, onLeave, clearDisabled: true });
    expect(root).toHaveAccessibleDescription(/오른쪽 방향키로 나가기/);
    expect(root).not.toHaveAccessibleDescription(/내용 삭제/);
    fireEvent.keyDown(row, { key: 'ArrowLeft' });
    expect(root).not.toHaveAttribute('data-reveal');
    for (const end of [205, 5]) {
        pointer(row, 'pointerdown', 275, 100);
        pointer(row, 'pointermove', end, 100);
        expect(root.style.getPropertyValue('--reserve-messenger-row-drag-offset')).toBe('0px');
        pointer(root, 'pointerup', end, 100);
        fireEvent.click(row, { detail: 1 });
        expect(root).not.toHaveAttribute('data-reveal');
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClear).not.toHaveBeenCalled();
    expect(onVisibilityChange).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: '가게 문의 채팅방 나가기' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('이 브라우저에서');
    fireEvent.click(screen.getByRole('button', { name: '나가기' }));
    await waitFor(() => expect(onLeave).toHaveBeenCalledOnce());
});

it('returns focus to a closed AI row when cancelling the keyboard action', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const { row, root } = setup({ onClear, onLeave: vi.fn() });
    row.focus();
    await user.keyboard('{ArrowLeft}{Tab}{Enter}');
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => expect(row).toHaveFocus());
    expect(root).not.toHaveAttribute('data-reveal');
    expect(onClear).not.toHaveBeenCalled();
});

it('keeps the row free of a menu and allows keyboard reveal, restore and Escape', async () => {
    const user = userEvent.setup();
    const { row, root, onVisibilityChange } = setup({ hidden: true, onLeave: vi.fn() });
    expect(screen.queryByRole('button', { name: '가게 문의 대화 메뉴' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '가게 문의 복원' })).not.toBeInTheDocument();
    row.focus();
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    await user.tab();
    const leave = screen.getByRole('button', { name: '가게 문의 채팅방 나가기' });
    expect(leave).toHaveFocus();
    fireEvent.keyDown(leave, { key: 'Escape' });
    expect(row).toHaveFocus();
    expect(root).not.toHaveAttribute('data-reveal');
    fireEvent.keyDown(row, { key: 'ArrowLeft' });
    const restore = screen.getByRole('button', { name: '가게 문의 복원' });
    await user.tab();
    expect(restore).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledExactlyOnceWith(false));
});

it('closes an open action when another row or control is pressed', () => {
    const { row, root } = setup();
    fireEvent.keyDown(row, { key: 'ArrowLeft' });
    fireEvent.pointerDown(document.body);
    expect(root).not.toHaveAttribute('data-reveal');
});

it('keeps a failed action available and prevents duplicate submissions', async () => {
    let reject;
    const onVisibilityChange = vi.fn(() => new Promise((_, fail) => { reject = fail; }));
    const { row, root } = setup({ onVisibilityChange });
    fireEvent.keyDown(row, { key: 'ArrowLeft' });
    const action = screen.getByRole('button', { name: '가게 문의 숨기기' });
    fireEvent.click(action);
    fireEvent.click(action);
    expect(onVisibilityChange).toHaveBeenCalledOnce();
    await act(async () => reject(new Error('network unavailable')));
    expect(root).toHaveAttribute('data-reveal', 'left');
    expect(await screen.findByText('대화 표시를 변경하지 못했어요. 다시 시도해주세요.')).toBeInTheDocument();
    expect(action).not.toBeDisabled();
});
