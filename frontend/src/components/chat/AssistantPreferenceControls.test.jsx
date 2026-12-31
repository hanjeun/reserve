import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AssistantPreferenceControls from './AssistantPreferenceControls';

function setStored(setting, value) {
    const key = 'reserve:chat-' + setting;
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
}

afterEach(() => {
    act(() => ['background', 'font', 'preview'].forEach(setting => setStored(setting, null)));
});

it('대화 설정에서 화면 설정과 메시지 원문을 제외하고 현재 브라우저의 선택만 보여줘요', () => {
    setStored('background', 'lavender');
    setStored('font', 'large');
    setStored('preview', 'off');
    const view = render(<AssistantPreferenceControls controls={{ kind: 'read', setting: 'chat' }} />);
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
        '내 말풍선 색 · 블루', '대화 배경색 · 라벤더', '대화 글자 크기 · 크게', '메시지 미리보기 · 꺼짐',
    ]);
    view.rerender(<AssistantPreferenceControls controls={{ kind: 'read', setting: 'preview' }} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    act(() => setStored('preview', 'on'));
    expect(screen.getByRole('listitem')).toHaveTextContent('메시지 미리보기 · 켜짐');
});

it.each([
    ['background', 'mint', '대화 배경색 · 기본 → 민트'],
    ['font', 'largest', '대화 글자 크기 · 기본 → 아주 크게'],
    ['preview', 'off', '메시지 미리보기 · 켜짐 → 꺼짐'],
])('%s 설정은 확인 처리에서 승인한 경우에만 반영해요', (setting, value, description) => {
    const resolve = vi.fn();
    const controls = { kind: 'change', setting, value, expiresAt: Date.now() + 300000 };
    render(<AssistantPreferenceControls controls={controls} resolve={resolve} />);
    expect(screen.getByText(description)).toBeVisible();
    if (setting === 'preview') expect(screen.getByText(/PC 알림 문구는 그대로/)).toBeVisible();
    expect(screen.getByRole('button', { name: '취소' }).nextElementSibling).toBe(screen.getByRole('button', { name: '적용하기' }));
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(resolve).toHaveBeenCalledWith('설정을 그대로 뒀어요.');
    fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
    expect(localStorage.getItem('reserve:chat-' + setting)).toBeNull();
    act(() => resolve.mock.calls[1][1]());
    expect(localStorage.getItem('reserve:chat-' + setting)).toBe(value);
    expect(screen.queryByRole('button', { name: '적용하기' })).toBeNull();
});

it('만료된 요청과 허용하지 않은 값에는 확인 버튼을 제공하지 않아요', () => {
    const resolve = vi.fn();
    const controls = { kind: 'change', setting: 'preview', value: 'off', expiresAt: Date.now() - 1 };
    const view = render(<AssistantPreferenceControls controls={controls} resolve={resolve} />);
    expect(screen.getByRole('status')).toHaveTextContent('만료');
    expect(screen.queryByRole('button')).toBeNull();
    view.unmount();
    render(<AssistantPreferenceControls controls={{ ...controls, value: 'large', expiresAt: Date.now() + 300000 }} resolve={resolve} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
});
