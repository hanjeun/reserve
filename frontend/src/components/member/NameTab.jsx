import { useLayoutEffect, useState } from 'react';
import { Form } from 'antd';
import { Button, FormInput } from '../../components/common';
import { useMessage } from '../../hooks';
import { memberService } from '../../services';
import { handleApiError } from '../../utils/errorHandler';
import useMemberSave from '../../hooks/useMemberSave';

const NameTab = ({ user }) => {
    const { message } = useMessage();
    const [form] = Form.useForm();
    const { loading, save } = useMemberSave(user, 'name');
    const [edit, setEdit] = useState(0);
    const savedName = user?.name ?? '';
    const canSave = name => !loading && user?.id != null && typeof user.name === 'string'
        && typeof name === 'string' && name.trim() !== savedName.trim();

    useLayoutEffect(() => {
        if (!edit) form.setFieldsValue({ name: savedName });
    }, [edit, form, savedName]);

    const onFinish = values => {
        if (!canSave(values.name)) return;
        const name = values.name.trim();
        return save({
            submit: () => memberService.updateMember(user.id, { name }),
            select: saved => saved.name === name ? { name } : null,
            success: () => {
                // 저장하는 사이 새로 입력하거나 비운 값은 다음 저장까지 유지해요.
                setEdit(current => current === edit ? 0 : current);
                message.success('이름이 변경됐어요');
            },
            failure: err => handleApiError(err, message, '이름 변경에 실패했어요'),
        });
    };

    return (
        <Form form={form} layout="vertical" onFinish={onFinish}
            initialValues={{ name: savedName }} onValuesChange={({ name }) => setEdit(current => !loading && name === savedName ? 0 : current + 1)}
            requiredMark={false} size="large">
            <Form.Item name="name" style={{ marginBottom: 16 }} rules={[
                { required: true, whitespace: true, message: '이름을 입력해주세요' },
                { min: 2, max: 20, transform: value => value?.trim(), message: '2~20자 사이로 입력해주세요' },
            ]}>
                <FormInput placeholder="새 이름" glassPreview />
            </Form.Item>
            <Form.Item noStyle shouldUpdate>
                {({ getFieldValue }) => <Button variant="primary" htmlType="submit" loading={loading}
                    disabled={!canSave(getFieldValue('name'))} block>저장</Button>}
            </Form.Item>
        </Form>
    );
};

export default NameTab;
