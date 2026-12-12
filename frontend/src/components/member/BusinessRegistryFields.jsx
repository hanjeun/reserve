import { useRef } from 'react';
import { Form } from 'antd';
import { useQuery } from '@tanstack/react-query';
import BusinessNameField from './BusinessNameField';
import FormInput from '../common/FormInput';
import { currentSession } from '../../api/sessionScope';
import { businessService } from '../../services';

export default function BusinessRegistryFields({ form }) {
    const { data: capabilities } = useQuery({
        queryKey: ['business-verification', 'registry', currentSession().epoch],
        queryFn: ({ signal }) => businessService.registryCapabilities(signal),
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        retry: false,
    });
    const picked = useRef(null);
    const pickBusiness = ({ businessName, businessNumber }) => {
        const previous = form.getFieldValue('businessNumber');
        // 장소 검색에는 사업자 번호가 없으므로 직접 입력한 번호를 보존한다.
        const number = businessNumber || (picked.current ? '' : previous);
        picked.current = number && (picked.current || number !== previous) ? number : null;
        form.setFieldsValue({ businessName, businessNumber: number });
    };
    const editName = () => {
        if (picked.current && form.getFieldValue('businessNumber') === picked.current) {
            form.setFieldValue('businessNumber', '');
        }
        picked.current = null;
    };

    return <div className="reserve-business-registry">
        <Form.Item name="businessName" label="상호명"
            rules={[{ required: true, whitespace: true, message: '상호명을 입력해주세요' }]}>
            <BusinessNameField enabled={Boolean(capabilities?.search)} onPick={pickBusiness} onChange={editName} />
        </Form.Item>
        <Form.Item name="businessNumber">
            <FormInput placeholder="사업자 등록번호" aria-label="사업자 등록번호" inputMode="numeric"
                onChange={() => { picked.current = null; }} />
        </Form.Item>
    </div>;
}
