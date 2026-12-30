import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Form } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import { buildStoreFormData } from '../../../utils/form';
import { IdentityQuestion } from '../onboarding/IdentityQuestion';
import StoreBasicInfo from './StoreBasicInfo';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../api/axios', () => ({ default: api }));
vi.mock('./StoreImages', () => ({ default: () => null }));

afterEach(() => {
    vi.unstubAllEnvs();
    api.get.mockReset();
    api.post.mockReset();
});

function renderAddressForm(mode, initialValues) {
    let form;
    function Harness() {
        const [instance] = Form.useForm();
        form = instance;
        return <Form form={instance} initialValues={initialValues}>
            {mode === 'edit' ? <StoreBasicInfo form={instance} /> : <IdentityQuestion change={instance.setFieldsValue} />}
        </Form>;
    }
    render(<Harness />);
    return form;
}

it.each(['create', 'edit'])('selects a public address in the %s form without submitting stale location fields', async mode => {
    const initialValues = mode === 'edit' ? {
        address: '기존로 1', zipCode: '04567', addressDetail: '이전 시설', latitude: 37, longitude: 127,
    } : {};
    api.post.mockResolvedValueOnce([{
        roadAddress: '새도로 2', jibunAddress: '새동 5', zipCode: '01234', buildingName: '검증관',
    }]);
    const form = renderAddressForm(mode, initialValues);
    const input = screen.getByRole('textbox', { name: '주소' });
    if (mode === 'edit') {
        fireEvent.focus(input);
        expect(instanceLocation(form)).toEqual(initialValues);
    }
    fireEvent.change(input, { target: { value: '새도로' } });
    expect(input).toHaveValue('새도로');
    expect(form.getFieldValue('address')).toBeFalsy();
    const option = await screen.findByRole('option');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenLastCalledWith('/api/address/store-search', { query: '새도로' });
    fireEvent.mouseDown(option);
    expect(form.getFieldValue('addressDetail')).toBe('검증관');
    await waitFor(() => expect(screen.getByLabelText('상세주소')).toHaveValue('검증관'));
    expect(screen.getByRole('textbox', { name: '상세주소' })).toHaveValue('검증관');
    expect(input).toHaveValue('새도로 2');
    expect(screen.getByText('01234', { selector: '.reserve-store-form-address-box > div' })).toBeVisible();
    await waitFor(() => expect(screen.getByText('01234')).toBeVisible());
    const data = buildStoreFormData(form.getFieldsValue(true));
    expect(data.get('address')).toBe('새도로 2');
    expect(data.get('zipCode')).toBe('01234');
    expect(data.get('addressDetail')).toBe('검증관');
    expect(data.has('latitude')).toBe(false);
    expect(data.has('longitude')).toBe(false);
});

it.each(['create', 'edit'])('keeps Kakao address selection and submission in the %s production form by default', async mode => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_JUSO_STORE_SEARCH_ENABLED', mode === 'create' ? undefined : 'false');
    const original = mode === 'edit' ? {
        address: '합성로 1', zipCode: '00001', addressDetail: '합성관', latitude: 1, longitude: 2,
    } : {};
    api.get.mockResolvedValueOnce({ documents: [{
        road_address: { address_name: '가상로 2', zone_no: '00002', building_name: '가상관' },
        address: { address_name: '가상동 2' }, x: '4', y: '3',
    }] });
    const form = renderAddressForm(mode, original);
    const input = screen.getByRole('textbox', { name: '주소' });
    if (mode === 'edit') {
        fireEvent.focus(input);
        expect(instanceLocation(form)).toEqual(original);
        fireEvent.change(screen.getByRole('textbox', { name: '상세주소' }), { target: { value: '합성관 가상층' } });
        const unchanged = buildStoreFormData(form.getFieldsValue(true));
        expect(unchanged.get('latitude')).toBe('1');
        expect(unchanged.get('longitude')).toBe('2');
        expect(unchanged.get('addressDetail')).toBe('합성관 가상층');
    }
    fireEvent.change(input, { target: { value: '가상로' } });
    expect(form.getFieldValue('address')).toBeFalsy();
    const option = await screen.findByRole('option');
    expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/address/search', { params: { query: '가상로' } });
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.queryByText('출처 · 행정안전부')).not.toBeInTheDocument();
    fireEvent.mouseDown(option);
    expect(form.getFieldValue('addressDetail')).toBe('가상관');
    await waitFor(() => expect(screen.getByLabelText('상세주소')).toHaveValue('가상관'));
    expect(screen.getByRole('textbox', { name: '상세주소' })).toHaveValue('가상관');
    const data = buildStoreFormData(form.getFieldsValue(true));
    expect(data.get('address')).toBe('가상로 2');
    expect(data.get('zipCode')).toBe('00002');
    expect(data.get('addressDetail')).toBe('가상관');
    expect(data.get('latitude')).toBe('3');
    expect(data.get('longitude')).toBe('4');
});

function instanceLocation(form) {
    return form.getFieldsValue(['address', 'zipCode', 'addressDetail', 'latitude', 'longitude']);
}
