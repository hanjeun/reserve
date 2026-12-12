import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useChatMessageHold from './useChatMessageHold';

const finger = (clientX, clientY = 100) => ({ identifier: 1, clientX, clientY });

function Thread({ onReply, onMenu, onPhoto }) {
    const gestures = useChatMessageHold(1, onReply);
    return <div className="reserve-messenger-thread-body">
        <textarea aria-label="메시지 입력" />
        <div {...gestures}>
            <div className="reserve-chat-message-row" data-message-id="9" data-replyable="true">
                <div className="reserve-chat-message-bubble"><span>대화 본문</span></div>
                <div className="reserve-chat-image-message"><button onClick={onPhoto}>사진</button></div>
                <span className="reserve-chat-message-meta">
                    <button className="reserve-chat-message-actions" onClick={onMenu}>메시지 관리</button>
                </span>
            </div>
        </div>
    </div>;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('opens the menu during a steady hold and suppresses the following photo click', () => {
    const onMenu = vi.fn(), onReply = vi.fn(), onPhoto = vi.fn();
    render(<Thread onMenu={onMenu} onReply={onReply} onPhoto={onPhoto} />);
    const photo = screen.getByRole('button', { name: '사진' });
    fireEvent.touchStart(photo, { touches: [finger(100)] });
    act(() => vi.advanceTimersByTime(499));
    expect(onMenu).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onMenu).toHaveBeenCalledTimes(1);
    fireEvent.touchEnd(photo, { touches: [], changedTouches: [finger(100)] });
    fireEvent.click(photo, { detail: 1 });
    expect(onPhoto).not.toHaveBeenCalled();
    expect(onReply).not.toHaveBeenCalled();
    fireEvent.pointerDown(photo, { pointerType: 'touch' });
    fireEvent.click(photo, { detail: 1 });
    expect(onPhoto).toHaveBeenCalledTimes(1);
});

it('uses a rightward swipe only for reply and keeps a vertical drag eligible for scrolling', () => {
    const onMenu = vi.fn(), onReply = vi.fn(), onPhoto = vi.fn();
    render(<Thread onMenu={onMenu} onReply={onReply} onPhoto={onPhoto} />);
    const photo = screen.getByRole('button', { name: '사진' });
    fireEvent.touchStart(photo, { touches: [finger(100)] });
    fireEvent.touchMove(photo, { touches: [finger(104, 145)] });
    act(() => vi.advanceTimersByTime(600));
    fireEvent.touchEnd(photo, { touches: [], changedTouches: [finger(104, 145)] });
    expect(onMenu).not.toHaveBeenCalled();
    expect(onReply).not.toHaveBeenCalled();

    fireEvent.touchStart(photo, { touches: [finger(100)] });
    fireEvent.touchMove(photo, { touches: [finger(163, 102)] });
    act(() => vi.advanceTimersByTime(600));
    fireEvent.touchEnd(photo, { touches: [], changedTouches: [finger(163, 102)] });
    fireEvent.click(photo, { detail: 1 });
    expect(onReply).toHaveBeenCalledExactlyOnceWith(9);
    expect(onMenu).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
});

const pointer = (clientX, clientY = 100) => ({ pointerType: 'mouse', pointerId: 3, isPrimary: true, button: 0, clientX, clientY });

it.each(['사진', '말풍선'])('%s을 마우스로 끌면 한 번만 답장하고 짧은 클릭과 키보드 조작은 유지해요', kind => {
    const onMenu = vi.fn(), onReply = vi.fn(), onPhoto = vi.fn();
    render(<Thread onMenu={onMenu} onReply={onReply} onPhoto={onPhoto} />);
    const target = kind === '사진' ? screen.getByRole('button', { name: '사진' }) : screen.getByText('대화 본문').parentElement;
    const row = target.closest('[data-message-id]');
    target.setPointerCapture = vi.fn();
    const composer = screen.getByRole('textbox');
    composer.focus();
    fireEvent.pointerDown(target, pointer(100));
    if (kind === '사진') target.focus();
    expect(target.setPointerCapture).toHaveBeenCalledWith(3);
    fireEvent.pointerMove(target, pointer(165));
    expect(row).toHaveAttribute('data-reply-dragging', 'true');
    expect(row.style.getPropertyValue('--reserve-chat-reply-x')).toBe('65px');
    fireEvent.pointerUp(target, pointer(167));
    fireEvent.click(target, { detail: 1 });
    expect(onReply).toHaveBeenCalledExactlyOnceWith(9);
    expect(row).not.toHaveAttribute('data-reply-dragging');
    expect(row.style.getPropertyValue('--reserve-chat-reply-x')).toBe('');
    expect(onMenu).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
    fireEvent.pointerDown(target, pointer(100));
    fireEvent.pointerUp(target, pointer(101));
    fireEvent.click(target, { detail: 1 });
    expect(kind === '사진' ? onPhoto : onMenu).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '사진' }), { detail: 0 });
    expect(onPhoto).toHaveBeenCalledTimes(kind === '사진' ? 2 : 1);
});

it('글자 선택·세로 이동·취소·되돌린 드래그에서는 답장을 시작하지 않아요', () => {
    const onReply = vi.fn();
    render(<Thread onReply={onReply} />);
    const text = screen.getByText('대화 본문');
    const photo = screen.getByRole('button', { name: '사진' });
    fireEvent.pointerDown(text, pointer(40));
    fireEvent.pointerMove(text, pointer(125));
    fireEvent.pointerUp(text, pointer(125));
    for (const stop of [() => fireEvent.pointerCancel(photo, pointer(165)), () => fireEvent.scroll(window),
        () => fireEvent.lostPointerCapture(photo, pointer(165)), () => fireEvent.blur(window)]) {
        fireEvent.pointerDown(photo, pointer(100));
        fireEvent.pointerMove(photo, pointer(165));
        stop();
        fireEvent.pointerUp(photo, pointer(165));
        expect(photo.closest('[data-message-id]')).not.toHaveAttribute('data-reply-dragging');
    }
    fireEvent.pointerDown(photo, pointer(100));
    fireEvent.pointerMove(photo, pointer(165));
    fireEvent.pointerUp(photo, pointer(129));
    fireEvent.pointerDown(photo, pointer(100));
    fireEvent.pointerMove(photo, pointer(102, 150));
    fireEvent.pointerUp(photo, pointer(175));
    expect(onReply).not.toHaveBeenCalled();
});

it('빠르게 밀 때 손을 뗀 좌표만 있어도 답장하고 가장자리·두 손가락·권한 변경을 무시해요', () => {
    const onReply = vi.fn();
    const { rerender } = render(<Thread onReply={onReply} />);
    const text = screen.getByText('대화 본문');
    const end = () => fireEvent.touchEnd(text, { touches: [], changedTouches: [finger(154)] });
    fireEvent.touchStart(text, { touches: [finger(16)] });
    end();
    fireEvent.touchStart(text, { touches: [finger(100), { ...finger(140), identifier: 2 }] });
    end();
    fireEvent.touchStart(text, { touches: [finger(100)] });
    end();
    expect(onReply).toHaveBeenCalledExactlyOnceWith(9);
    fireEvent.touchStart(text, { touches: [finger(100)] });
    rerender(<Thread />);
    end();
    expect(onReply).toHaveBeenCalledTimes(1);
});
