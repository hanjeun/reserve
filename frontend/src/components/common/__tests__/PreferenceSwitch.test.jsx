import { fireEvent, render, screen } from '@testing-library/react';
import { Form } from 'antd';
import { expect, it, vi } from 'vitest';
import PreferenceSwitch from '../PreferenceSwitch';
import { GlassPreviewContext } from '../glassPreviewContext';

const glass = {
    Switch: ({ label, size, checked, onChange }) => <button type="button" role="switch" aria-label={label}
        data-size={size} aria-checked={checked} onClick={() => onChange(!checked)} />,
};

it('즉시 반영하는 설정만 원본 스위치를 쓰고 렌더러가 없어도 조작할 수 있어요', () => {
    const change = vi.fn();
    const view = preview => <GlassPreviewContext.Provider value={preview}>
        <PreferenceSwitch instant size="small" aria-label="계절 효과" checked onChange={change} />
    </GlassPreviewContext.Provider>;
    const { rerender } = render(view(glass));
    const toggle = screen.getByRole('switch', { name: '계절 효과' });
    expect(toggle).toHaveAttribute('data-size', 'sm');
    fireEvent.click(toggle);
    expect(change).toHaveBeenCalledExactlyOnceWith(false);
    rerender(view(null));
    const fallback = screen.getByRole('switch', { name: '계절 효과' });
    expect(fallback).toBeChecked();
    fireEvent.click(fallback);
    expect(change.mock.calls.map(([checked]) => checked)).toEqual([false, false]);
});

it('저장 중 중복 조작을 막고 실패 후에도 서버가 확정한 값과 입력을 유지해요', () => {
    const change = vi.fn();
    const view = (loading, checked = true) => <GlassPreviewContext.Provider value={glass}>
        <PreferenceSwitch aria-label="배지 공개" checked={checked} loading={loading} onChange={change} />
    </GlassPreviewContext.Provider>;
    const { rerender } = render(view(false));
    const toggle = screen.getByRole('switch', { name: '배지 공개' });
    fireEvent.click(toggle);
    rerender(view(true));
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(change).toHaveBeenCalledTimes(1);
    rerender(view(false));
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    rerender(view(false, false));
    expect(toggle).not.toBeChecked();
});

it('폼의 레이블 연결과 비활성 상태를 글래스 설정에서도 유지해요', () => {
    render(<GlassPreviewContext.Provider value={glass}>
        <Form disabled initialValues={{ accepts: true }}>
            <Form.Item name="accepts" label="새 메시지 받기" valuePropName="checked"><PreferenceSwitch /></Form.Item>
        </Form>
    </GlassPreviewContext.Provider>);
    const toggle = screen.getByRole('switch', { name: '새 메시지 받기' });
    expect(toggle).toBeDisabled();
    expect(toggle).toBeChecked();
    expect(screen.getByLabelText('새 메시지 받기')).toBe(toggle);
});
