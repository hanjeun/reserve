import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Form } from 'antd';
import { beforeEach, expect, it, vi } from 'vitest';
import BusinessRegistryFields from './BusinessRegistryFields';

const { registryCapabilities, searchRegistry, checkRegistry, submit } = vi.hoisted(() => ({
    registryCapabilities: vi.fn(), searchRegistry: vi.fn(), checkRegistry: vi.fn(), submit: vi.fn(),
}));
vi.mock('../../services', () => ({ businessService: { registryCapabilities, searchRegistry, checkRegistry } }));

function ApplicationForm() {
    const [form] = Form.useForm();
    return <Form form={form} initialValues={{ businessName: '합성 가게', businessNumber: '' }} onFinish={submit}>
        <BusinessRegistryFields form={form} />
    </Form>;
}

function showForm() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><ApplicationForm /></QueryClientProvider>);
}

beforeEach(() => {
    registryCapabilities.mockReset().mockResolvedValue({ search: true, check: true });
    searchRegistry.mockReset();
    checkRegistry.mockReset();
    submit.mockReset();
});

it('fills the registration fields only after the applicant selects a public result', async () => {
    searchRegistry.mockResolvedValue([{ businessName: '합성 가게 등록 상호', businessNumber: '1234567890', region: '서울특별시' }]);
    showForm();

    const name = await screen.findByRole('combobox', { name: '상호명' });
    expect(screen.queryByText(/검색 시도|상호 찾기|상호 검색$/)).toBeNull();
    expect(screen.queryByPlaceholderText('예시 서울특별시')).toBeNull();
    expect(screen.queryByRole('button', { name: '상호 검색 지역' })).toBeNull();
    expect(screen.queryByText(/국세청/)).toBeNull();
    change(name, '합성 가게 등');
    const option = await screen.findByRole('option', { name: /합성 가게 등록 상호.*서울특별시.*7890/ });

    expect(searchRegistry).toHaveBeenCalledWith({ name: '합성 가게 등', includePlaces: true }, expect.any(AbortSignal));
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('');
    expect(option).not.toHaveTextContent('1234567890');
    fireEvent.click(option);
    expect(name).toHaveValue('합성 가게 등록 상호');
    expect(name).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('1234567890');
    await act(() => new Promise(resolve => setTimeout(resolve, 600)));
    expect(searchRegistry).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
});

const change = (field, value) => fireEvent.change(field, { target: { value } });
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 610)));

it('상호를 바꾸면 자동으로 채운 번호만 비우고 직접 입력한 번호는 유지해요', async () => {
    searchRegistry.mockResolvedValue([{ businessName: '예시 식당', businessNumber: '1234567890' }]);
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    const number = screen.getByLabelText('사업자 등록번호');
    change(name, '예시');
    await screen.findByRole('option');
    fireEvent.blur(name);
    fireEvent.focus(name);
    fireEvent.click(await screen.findByRole('option'));
    expect(number).toHaveValue('1234567890');
    change(name, '다른 상호');
    expect(number).toHaveValue('');
    fireEvent.click(await screen.findByRole('option'));
    change(number, '1234567891');
    change(name, '직접 입력');
    expect(number).toHaveValue('1234567891');
    expect(submit).not.toHaveBeenCalled();
});

it('수정 전 값, 한 글자와 한글 조합 중에는 조회하지 않고 입력이 끝난 뒤 한 번만 검색해요', async () => {
    searchRegistry.mockResolvedValue([{ businessName: '국밥 예시점', businessNumber: '1112233333', region: '경기도' }]);
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    await settle();
    change(name, 'ㅇ');
    await settle();
    fireEvent.compositionStart(name);
    change(name, '국밥');
    await settle();
    expect(searchRegistry).not.toHaveBeenCalled();
    fireEvent.compositionEnd(name);
    change(name, '국밥 예');
    change(name, '국밥 예시');
    const option = await screen.findByRole('option');
    expect(searchRegistry).toHaveBeenCalledExactlyOnceWith({ name: '국밥 예시', includePlaces: true }, expect.any(AbortSignal));
    fireEvent.keyDown(name, { key: 'ArrowDown' });
    expect(name).toHaveAttribute('aria-activedescendant', option.id);
    fireEvent.keyDown(name, { key: 'Enter', isComposing: true });
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('');
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('1112233333');
    expect(checkRegistry).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
});

it('이전 요청을 취소하고 늦은 응답·재검색·목록 닫기가 직접 입력을 바꾸지 않아요', async () => {
    let finish;
    searchRegistry.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce([{ businessName: '새 가게', businessNumber: '2223344444' }]);
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    change(name, '이전 상호');
    await waitFor(() => expect(searchRegistry).toHaveBeenCalledOnce());
    const signal = searchRegistry.mock.calls[0][1];
    change(name, '새 상호');
    expect(signal.aborted).toBe(true);
    await screen.findByRole('option', { name: /새 가게/ });
    await act(async () => finish([{ businessName: '이전 가게', businessNumber: '1112233333' }]));
    expect(screen.queryByText('이전 가게')).toBeNull();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(name, { key: 'ArrowDown' });
    await screen.findByRole('option', { name: /새 가게/ });
    fireEvent.blur(name);
    expect(name).toHaveValue('새 상호');
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('');
    expect(searchRegistry).toHaveBeenCalledTimes(2);
});

it('검색 결과가 없거나 호출 한도에 도달해도 직접 입력할 수 있고 재시도하지 않아요', async () => {
    searchRegistry.mockResolvedValueOnce([]).mockRejectedValueOnce({ status: 429, retryAfterSeconds: 60 });
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    change(name, '합성 식당');
    await screen.findByText(/검색 결과가 없어요/);
    change(name, '합성 카페');
    await screen.findByText(/검색 한도에 도달/);
    change(name, '직접 입력');
    await settle();
    expect(searchRegistry).toHaveBeenCalledTimes(2);
    expect(name).toHaveValue('직접 입력');
    expect(screen.getByLabelText('사업자 등록번호')).toBeEnabled();
});

it('다양한 업종의 장소 결과는 상호명만 채우고 직접 입력한 번호와 별도로 처리해요', async () => {
    searchRegistry.mockResolvedValue([{ businessName: '합성 공방', businessNumber: '', region: '대전 예시동' }]);
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    const number = screen.getByLabelText('사업자 등록번호');
    change(number, '1234567890');
    change(name, '공방');
    const option = await screen.findByRole('option', { name: /합성 공방.*대전 예시동/ });
    expect(option).not.toHaveTextContent('***');
    fireEvent.mouseDown(option);
    expect(name).toHaveValue('합성 공방');
    expect(number).toHaveValue('1234567890');
    expect(screen.queryByText(/국세청/)).toBeNull();
    expect(checkRegistry).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
});

it('한도 확인이 지연된 동안 검색어를 바꿔도 서버 호출을 반복하지 않아요', async () => {
    searchRegistry.mockRejectedValue({ status: 503, retryAfterSeconds: 3 });
    showForm();
    const name = await screen.findByRole('combobox', { name: '상호명' });
    change(name, 'BHC');
    await screen.findByText(/잠시 지연/);
    change(name, 'BHC 지점');
    await settle();
    expect(searchRegistry).toHaveBeenCalledTimes(1);
    expect(name).toHaveValue('BHC 지점');
});

it('leaves the manual application fields available when the provider keys are absent', async () => {
    registryCapabilities.mockResolvedValue({ search: false, check: false });
    showForm();

    await waitFor(() => expect(registryCapabilities).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('상호명')).toBeEnabled();
    expect(screen.queryByRole('button', { name: '상호 찾기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '국세청 확인' })).toBeNull();
    expect(screen.queryByRole('button', { name: '상호 검색 지역' })).toBeNull();
    change(screen.getByLabelText('상호명'), '직접 등록');
    await settle();
    expect(searchRegistry).not.toHaveBeenCalled();
});
