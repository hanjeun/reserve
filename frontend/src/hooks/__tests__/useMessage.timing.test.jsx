import { App, ConfigProvider } from 'antd';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { appMessageConfig } from '../../components/common/appProviderConfig';
import useMessage from '../useMessage';

function Controls({ closed }) {
    const { message } = useMessage();
    const show = checked => message.success({ key: 'account-preference:seasonEffect',
        content: checked ? '계절 효과를 켰어요.' : '계절 효과를 껐어요.', onClose: closed });
    return <>
        <button type="button" onClick={() => show(true)}>켜기</button>
        <button type="button" onClick={() => show(false)}>끄기</button>
    </>;
}

afterEach(() => vi.useRealTimers());

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const advance = time => act(async () => { await vi.advanceTimersByTimeAsync(time); });

it('replaces a preference notice in place and closes it after the latest change', async () => {
    vi.useFakeTimers();
    render(<ConfigProvider theme={{ token: { motion: false } }}>
        <App message={appMessageConfig}><Controls /></App>
    </ConfigProvider>);
    click('켜기');
    await act(async () => { await vi.dynamicImportSettled(); });
    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('계절 효과를 켰어요.');
    fireEvent.mouseEnter(notice);
    await advance(2000);

    click('끄기');
    expect(screen.getByRole('alert')).toBe(notice);
    expect(notice).toHaveTextContent('계절 효과를 껐어요.');
    await advance(1200);
    expect(notice).toBeInTheDocument();
    await advance(2000);
    expect(screen.queryByRole('alert')).toBeNull();
});

it('automatically closes a notice reopened during the previous exit animation', async () => {
    vi.useFakeTimers();
    const closed = vi.fn();
    render(<App message={appMessageConfig}><Controls closed={closed} /></App>);
    click('켜기');
    await act(async () => { await vi.dynamicImportSettled(); });
    const notice = screen.getByRole('alert');
    await advance(3100);
    expect(closed).toHaveBeenCalledOnce();
    expect(notice).toHaveClass('ant-message-fade-leave');

    click('끄기');
    expect(screen.getByRole('alert')).toBe(notice);
    await advance(3100);
    expect(closed).toHaveBeenCalledTimes(2);
});

it.each([true, false])('clears the previous swipe displacement after replacing a notice (released: %s)', async released => {
    vi.useFakeTimers();
    const closed = vi.fn();
    render(<App message={appMessageConfig}><Controls closed={closed} /></App>);
    click('켜기');
    await act(async () => { await vi.dynamicImportSettled(); });
    const notice = screen.getByRole('alert');
    const pointer = { pointerId: 1, button: 0, isPrimary: true };
    fireEvent.pointerDown(notice, { ...pointer, clientY: 96 });
    fireEvent.pointerMove(notice, { ...pointer, clientY: 32 });
    expect(notice.style.getPropertyValue('--reserve-message-drag-y')).toBe('-64px');
    if (released) {
        fireEvent.pointerUp(notice, { ...pointer, clientY: 32 });
        expect(closed).toHaveBeenCalledOnce();
        expect(notice.style.getPropertyValue('--reserve-message-drag-y')).toBe('-64px');
    }

    click('끄기');
    expect(screen.getByRole('alert')).toBe(notice);
    expect(notice).toHaveTextContent('계절 효과를 껐어요.');
    expect(notice).not.toHaveAttribute('data-message-dragging');
    expect(notice.style.getPropertyValue('--reserve-message-drag-y')).toBe('');
});

it('keeps explicit persistent notices and honors hover pause for timed notices that use it', async () => {
    vi.useFakeTimers();
    function ProgressControls() {
        const { message } = App.useApp();
        return <>
            <button type="button" onClick={() => message.loading({ key: 'save', content: '저장 중', duration: 0 })}>시작</button>
            <button type="button" onClick={() => message.success({ key: 'save', content: '저장 완료' })}>완료</button>
        </>;
    }
    render(<ConfigProvider theme={{ token: { motion: false } }}>
        <App message={appMessageConfig}><ProgressControls /></App>
    </ConfigProvider>);
    click('시작');
    await advance(4000);
    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('저장 중');

    click('완료');
    await advance(1200);
    fireEvent.mouseEnter(notice);
    await advance(4000);
    expect(notice).toHaveTextContent('저장 완료');
    fireEvent.mouseLeave(notice);
    await advance(2000);
    expect(screen.queryByRole('alert')).toBeNull();
});
