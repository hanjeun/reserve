import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import { expect, it, vi } from 'vitest';
import FilterMenu from './FilterMenu';
import FeedItemMenu from '../feed/FeedItemMenu';

const options = [{ value: 'first', label: '추천순' }, { value: 'second', label: '이름순' }];

// rc-dropdown은 메뉴가 열린 세 번째 프레임에 자동 포커스를 적용해요.
async function settleMenuFocus() {
    await act(async () => {
        for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
    });
}

it.each(['filter', 'feed'])('keeps the keyboard focus cue out of a pointer-opened %s menu', async kind => {
    const user = userEvent.setup();
    const change = vi.fn();
    render(<ConfigProvider theme={{ token: { motion: false } }}>
        {kind === 'filter'
            ? <FilterMenu value="second" aria-label="정렬" onChange={change} options={options} />
            : <FeedItemMenu label="게시글 관리" actions={[{ key: 'edit', label: '수정', icon: 'edit', onClick: change }]} />}
    </ConfigProvider>);
    const trigger = screen.getByRole('button');
    trigger.focus();
    await user.keyboard('{Enter}');
    const name = kind === 'filter' ? '이름순' : '수정';
    const item = (await screen.findAllByText(name)).find(node => node.closest('[role="menu"]')).closest('li');
    await waitFor(() => expect(item).toHaveFocus());
    await settleMenuFocus();
    expect(item).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    fireEvent.pointerDown(trigger, { pointerType: 'touch' });
    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu');
    await settleMenuFocus();
    expect(menu.contains(document.activeElement)).toBe(false);
    expect(menu.querySelector('.ant-dropdown-menu-item-active')).toBeNull();
    if (kind === 'filter') expect(menu.querySelector('[aria-checked="true"]')).toHaveTextContent('이름순');
    expect(change).not.toHaveBeenCalled();
});

it('tabs past a keyboard-opened filter without selecting a different sort', async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    render(<ConfigProvider theme={{ token: { motion: false } }}>
        <FilterMenu value="second" aria-label="정렬" onChange={change} options={options} />
        <button type="button">다음</button>
    </ConfigProvider>);
    const trigger = screen.getByRole('button', { name: '정렬' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const selected = await screen.findByRole('menuitemradio', { checked: true });
    await settleMenuFocus();
    expect(selected).toHaveFocus();
    await user.tab();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '다음' })).toHaveFocus();
    expect(change).not.toHaveBeenCalled();
});
