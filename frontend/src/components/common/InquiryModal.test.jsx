import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import AppFooter from '../layout/Footer';
import { WorkspaceNavigationContext } from '../layout/workspaceNavigation';
import InquiryModal from './InquiryModal';

vi.mock('../../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../hooks', async importOriginal => ({
    ...(await importOriginal()), useMessage: () => ({ message: { success: vi.fn(), error: vi.fn() } }),
}));

afterEach(() => vi.unstubAllGlobals());

it('빈 문의와 원래대로 지운 입력은 바로 닫고 실제 연락처와 본문은 보호해요', async () => {
    const user = userEvent.setup();
    const changes = [];
    const guard = {
        register: () => () => {},
        requestLeave: async (_, read) => { changes.push(read().dirty); return false; },
    };
    render(<MemoryRouter><WorkspaceNavigationContext.Provider value={guard}>
        <InquiryModal open onClose={vi.fn()} />
    </WorkspaceNavigationContext.Provider></MemoryRouter>);
    const form = within(await screen.findByRole('dialog'));
    const close = form.getByRole('button', { name: '취소' });
    await user.click(close);
    await user.click(form.getByRole('radio', { name: '결제' }));
    await user.click(close);
    const name = form.getByPlaceholderText('이름');
    await user.type(name, '문의자');
    await user.click(close);
    await user.clear(name);
    const body = form.getByPlaceholderText('문의하실 내용을 자세히 적어주세요.');
    await user.type(body, '본문');
    await user.click(close);
    await user.clear(body);
    await user.type(body, '  ');
    await user.click(close);
    expect(changes).toEqual([false, false, true, true, false]);
    expect(api.post).not.toHaveBeenCalled();
});

it('푸터에서 여덟 문의 유형을 열고 요청을 보내기 전에 선택 색만 바꿔요', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><AppFooter /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: '문의하기' }));
    const dialog = await screen.findByRole('dialog');
    const form = within(dialog);
    const group = form.getByRole('radiogroup', { name: '문의 유형' });
    expect(group).toHaveClass('reserve-segmented--filled', 'reserve-inquiry-types');
    expect(group).toHaveStyle({ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px' });
    expect(within(group).getAllByRole('radio').map(button => button.textContent))
        .toEqual(['예약', '결제', '환불', '가게', '광고', '리뷰', '계정', '기타']);
    const other = within(group).getByRole('radio', { name: '기타', checked: true });
    const payment = within(group).getByRole('radio', { name: '결제' });
    await user.click(payment);
    expect(payment).toBeChecked();
    expect(payment).toHaveClass('reserve-segmented-btn--active');
    expect(other).not.toHaveClass('reserve-segmented-btn--active');
    expect(api.post).not.toHaveBeenCalled();
});

it('previews a guest inquiry and its photo before sending the multipart request', async () => {
    const NativeURL = URL;
    vi.stubGlobal('URL', class extends NativeURL {
        static createObjectURL() { return 'blob:https://example.test/photo'; }
        static revokeObjectURL() {}
    });
    api.post.mockResolvedValue({ html: '<!DOCTYPE html><html><head></head><body>RESERVE · 합성 메일 디자인</body></html>' });
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<MemoryRouter><InquiryModal open onClose={onClose} /></MemoryRouter>);
    const dialog = await screen.findByRole('dialog');
    const form = within(dialog);
    await user.click(form.getByRole('radio', { name: '결제' }));
    await user.type(form.getByPlaceholderText('이름'), '합성 문의자');
    await user.type(form.getByPlaceholderText('example@email.com'), 'guest@example.test');
    await user.type(form.getByPlaceholderText('문의 제목을 입력하세요'), '사진 문의');
    await user.type(form.getByPlaceholderText('문의하실 내용을 자세히 적어주세요.'), '첨부를 확인해주세요.');
    await user.upload(dialog.querySelector('input[type="file"]'), new File(['photo'], 'inquiry.png', { type: 'image/png' }));

    await user.click(form.getByRole('button', { name: '미리보기' }));
    expect(form.getByText('guest@example.test')).toBeInTheDocument();
    expect(form.getByRole('button', { name: '첨부 사진 크게 보기' })).toBeInTheDocument();
    expect(await form.findByTitle('발송될 메일 디자인')).toHaveAttribute('sandbox', '');
    expect(form.getByTitle('발송될 메일 디자인').getAttribute('srcdoc')).toContain('합성 메일 디자인');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0]).toBe('/api/inquiries/preview');
    expect(api.post.mock.calls[0][1]).not.toBeInstanceOf(FormData);
    expect(api.post.mock.calls[0][1].category).toBe('PAYMENT');
    expect(form.getByText('결제')).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: '수정하기' }));
    expect(form.getByPlaceholderText('문의 제목을 입력하세요')).toHaveValue('사진 문의');
    expect(form.getByRole('radio', { name: '결제' })).toBeChecked();
    await user.click(form.getByRole('button', { name: '미리보기' }));
    await user.click(form.getByRole('button', { name: '보내기' }));
    expect(api.post).toHaveBeenCalledTimes(3);
    const [endpoint, data] = api.post.mock.lastCall;
    expect(endpoint).toBe('/api/inquiries');
    expect(data.get('request').type).toBe('application/json');
    const request = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(JSON.parse(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(data.get('request'));
    });
    expect(request.category).toBe('PAYMENT');
    expect(data.getAll('photos')).toEqual([expect.objectContaining({ name: 'inquiry.png', type: 'image/png' })]);
    expect(onClose).toHaveBeenCalledTimes(1);
});
