import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Form, Input } from 'antd';
import { beforeEach, expect, it, vi } from 'vitest';
import BusinessRegistryFields from './BusinessRegistryFields';

const { registryCapabilities, searchRegistry, checkRegistry, submit } = vi.hoisted(() => ({
    registryCapabilities: vi.fn(), searchRegistry: vi.fn(), checkRegistry: vi.fn(), submit: vi.fn(),
}));
vi.mock('../../services', () => ({ businessService: { registryCapabilities, searchRegistry, checkRegistry } }));

function ApplicationForm() {
    const [form] = Form.useForm();
    return <Form form={form} initialValues={{ businessName: '합성 가게', businessNumber: '' }} onFinish={submit}>
        <Form.Item name="businessName" label="상호명"><Input /></Form.Item>
        <Form.Item name="businessNumber" label="사업자 등록번호"><Input /></Form.Item>
        <BusinessRegistryFields form={form} onSelect={({ businessName, businessNumber }) =>
            form.setFieldsValue({ businessName, businessNumber })} />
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

    fireEvent.click(await screen.findByRole('button', { name: '상호 찾기' }));
    fireEvent.change(screen.getByLabelText('검색 시도 (선택)'), { target: { value: '서울특별시' } });
    fireEvent.click(screen.getByRole('button', { name: '상호 검색' }));
    const option = await screen.findByRole('button', { name: '합성 가게 등록 상호 · 서울특별시 · 번호 끝 7890자리' });

    expect(searchRegistry).toHaveBeenCalledWith({ name: '합성 가게', province: '서울특별시' }, expect.any(AbortSignal));
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('');
    fireEvent.click(option);
    expect(screen.getByLabelText('상호명')).toHaveValue('합성 가게 등록 상호');
    expect(screen.getByLabelText('사업자 등록번호')).toHaveValue('1234567890');
    expect(submit).not.toHaveBeenCalled();
});

it('checks the entered registration details and clears the result for changed input', async () => {
    checkRegistry.mockResolvedValue('MATCHED');
    showForm();

    fireEvent.click(await screen.findByRole('button', { name: '국세청 등록정보 확인' }));
    expect(screen.getByRole('button', { name: '등록정보 확인' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('사업자 등록번호'), { target: { value: '123-45-67890' } });
    fireEvent.change(screen.getByLabelText('대표자명'), { target: { value: '합성 대표' } });
    fireEvent.change(screen.getByLabelText('개업일'), { target: { value: '2020-03-14' } });
    const checkButton = screen.getByRole('button', { name: '등록정보 확인' });
    await waitFor(() => expect(checkButton).toBeEnabled());
    fireEvent.click(checkButton);

    expect(checkRegistry).toHaveBeenCalledWith({
        businessName: '합성 가게', businessNumber: '1234567890', representativeName: '합성 대표', openingDate: '2020-03-14',
    }, expect.any(AbortSignal));
    expect(await screen.findByText('국세청 등록 정보가 일치하고 영업 중이에요.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('상호명'), { target: { value: '수정한 상호' } });
    await waitFor(() => expect(screen.queryByText('국세청 등록 정보가 일치하고 영업 중이에요.')).toBeNull());
});

it('leaves the manual application fields available when the provider keys are absent', async () => {
    registryCapabilities.mockResolvedValue({ search: false, check: false });
    showForm();

    await waitFor(() => expect(registryCapabilities).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('상호명')).toBeEnabled();
    expect(screen.queryByRole('button', { name: '상호 찾기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '국세청 등록정보 확인' })).toBeNull();
});
