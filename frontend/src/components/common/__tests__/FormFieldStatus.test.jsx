import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Form } from 'antd';
import { expect, it, vi } from 'vitest';
import FormDatePicker from '../FormDatePicker';
import FormTimePicker from '../FormTimePicker';
import { FormField } from '../FormModal';
import FormInput from '../FormInput';
import FormSelect from '../FormSelect';
import FormTextArea from '../FormTextArea';
import { field } from '../../../styles/tokens';

it('connects direct controls to their visible labels and keeps the input when errors change', () => {
    const onChange = vi.fn();
    const view = error => <>
        <span id="guidance">한 줄로 입력해요.</span>
        <FormField label="제목" error={error}>
            <FormInput id="title" aria-describedby="guidance" onChange={onChange} />
        </FormField>
        <FormField label="내용"><FormTextArea /></FormField>
        <FormField label="가게"><FormSelect options={[]} /></FormField>
    </>;
    const { rerender } = render(view());
    const title = screen.getByRole('textbox', { name: '제목' });
    expect(title.id).toBe('title');
    expect(screen.getByRole('textbox', { name: '내용' }).id).not.toBe('');
    expect(screen.getByRole('combobox', { name: '가게' }).id).not.toBe('');
    fireEvent.change(title, { target: { value: '입력값' } });
    expect(onChange).toHaveBeenCalledOnce();
    rerender(view('제목을 확인해주세요.'));
    expect(screen.getByLabelText('제목')).toBe(title);
    expect(title).toHaveValue('입력값');
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveAttribute('aria-describedby', `guidance ${screen.getByRole('alert').id}`);
    expect(title).toHaveAccessibleDescription('한 줄로 입력해요. 제목을 확인해주세요.');
    rerender(view());
    expect(title).toHaveAttribute('aria-describedby', 'guidance');
    expect(title).not.toHaveAttribute('aria-invalid');
});

it('preserves explicit labels, descriptions and composite field boundaries', () => {
    render(<>
        <span id="details">추가 정보</span>
        <FormField label="요청" error="다시 확인해주세요.">
            <FormInput aria-label="요청 사항" aria-describedby="details" aria-invalid="grammar" />
        </FormField>
        <FormField label="참고"><FormTextArea aria-labelledby="details" /></FormField>
        <FormField label={<label htmlFor="reference">참조</label>}><FormInput id="reference" /></FormField>
        <FormField label="기간" error="기간을 확인해주세요.">
            <FormInput aria-label="시작" /><FormInput aria-label="종료" />
        </FormField>
    </>);
    const request = screen.getByRole('textbox', { name: '요청 사항' });
    expect(request).toHaveAttribute('aria-invalid', 'grammar');
    expect(request).toHaveAccessibleDescription('추가 정보 다시 확인해주세요.');
    expect(screen.getByRole('textbox', { name: '추가 정보' })).toHaveAttribute('aria-labelledby', 'details');
    expect(screen.getByLabelText('참조')).toHaveAttribute('id', 'reference');
    expect(screen.getByRole('textbox', { name: '시작' })).not.toHaveAttribute('aria-describedby');
    expect(screen.getByRole('textbox', { name: '종료' })).not.toHaveAttribute('aria-invalid');
});

it('supports standalone controls without a form-status warning or extra layout', () => {
    const errors = vi.spyOn(console, 'error');
    try {
        const { container } = render(<><FormDatePicker /><FormTimePicker /></>);
        expect(screen.getByRole('button', { name: '날짜 선택' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '시간 선택' })).toBeInTheDocument();
        expect(container.querySelector('.ant-form-item')).toBeNull();
        expect(errors.mock.calls.flat().some(value => String(value).includes('Form.Item.useStatus'))).toBe(false);
    } finally { errors.mockRestore(); }
});

it('inherits the actual parent field validation status through noStyle', async () => {
    render(<Form><Form.Item name="date" rules={[{ required: true }]}><FormDatePicker /></Form.Item>
        <Form.Item name="time" rules={[{ required: true }]}><FormTimePicker /></Form.Item>
        <button type="submit">확인</button></Form>);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    await waitFor(() => {
        expect(screen.getByRole('button', { name: '날짜 선택' }).style.boxShadow).toBe(field.errorRing);
        expect(screen.getByRole('button', { name: '시간 선택' }).style.boxShadow).toBe(field.errorRing);
    });
});
