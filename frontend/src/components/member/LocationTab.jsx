import { useLayoutEffect, useMemo, useState } from 'react';
import { Typography, Form, Input } from 'antd';
import { Button } from '../../components/common';
import AddressSearch from '../../components/store/StoreForm/AddressSearch';
import { useMessage } from '../../hooks';
import { memberService } from '../../services';
import { handleApiError } from '../../utils/errorHandler';
import { VALIDATION_RULES } from '../../utils/validation';
import { SCROLL_TO_FIRST_ERROR } from '../../utils/form';
import useMemberSave from '../../hooks/useMemberSave';
import { colors, fontSize } from '../../styles/tokens';

import styles from './myPageStyles';

const { Text } = Typography;
const LocationTab = ({ user }) => {
    const { message } = useMessage();
    const [form] = Form.useForm();
    const watchedZipCode = Form.useWatch('zipCode', form);
    const watchedAddressDetail = Form.useWatch('addressDetail', form);

    const { latitude, longitude } = user ?? {};
    const hasSaved = latitude != null && longitude != null;
    const savedAddress = useMemo(() => ({
        address: user?.locationAddress ?? '',
        zipCode: user?.locationZipCode ?? '',
        addressDetail: user?.locationAddressDetail ?? '',
    }), [user?.locationAddress, user?.locationZipCode, user?.locationAddressDetail]);
    const [selection, setSelection] = useState(null);
    const [edit, setEdit] = useState(0);
    const position = edit ? selection : hasSaved ? { latitude, longitude } : null;
    const markEdited = () => {
        if (!edit) setSelection(position);
        setEdit(current => current + 1);
    };
    const { loading, save } = useMemberSave(user, 'location');

    useLayoutEffect(() => {
        if (edit) return;
        form.setFieldsValue(savedAddress);
    }, [edit, form, savedAddress]);

    // 좌표만 저장된 회원은 표시할 주소가 없으므로 별도 안내를 사용한다.
    const savedWithoutAddress = hasSaved && !user?.locationAddress;

    // 같은 주소를 다시 골라도 기준점이나 상세주소가 달라지면 저장해요.
    const unchanged = (road, zipCode, detail) => Boolean(position && hasSaved && savedAddress.address
        && position.latitude === latitude && position.longitude === longitude
        && road === savedAddress.address && (zipCode ?? '') === savedAddress.zipCode
        && (detail ?? '').trim() === savedAddress.addressDetail.trim());

    const onFinish = values => {
        const coords = position;
        if (unchanged(values.address, values.zipCode, values.addressDetail)) return;
        // 좌표는 Form 외부 값이므로 직접 검증하고 주소 필드에 오류를 표시한다.
        if (!coords) {
            form.setFields([{ name: 'address', errors: ['검색 결과에서 주소를 선택해주세요'] }]);
            return;
        }
        return save({
            submit: () => memberService.updateLocation(user.id, {
                latitude: coords.latitude,
                longitude: coords.longitude,
                address: values.address,
                zipCode: values.zipCode ?? '',
                addressDetail: values.addressDetail?.trim() ?? '',
            }),
            select: saved => Number.isFinite(saved.latitude) && Number.isFinite(saved.longitude) && saved.locationAddress
                ? { latitude: saved.latitude, longitude: saved.longitude, locationAddress: saved.locationAddress,
                    locationZipCode: saved.locationZipCode, locationAddressDetail: saved.locationAddressDetail }
                : null,
            refresh: true,
            success: () => {
                setEdit(current => current === edit ? 0 : current);
                message.success('위치가 등록됐어요');
            },
            failure: err => handleApiError(err, message, '위치 등록에 실패했어요'),
        });
    };

    let noticeText;
    if (user?.locationAddress) {
        const full = [user.locationAddress, user.locationAddressDetail].filter(Boolean).join(' ');
        noticeText = `등록된 위치: ${full} — 거리순 가게 목록에서 위치 권한을 허용하지 않았을 때 이 주소가 기준이 돼요. 바꾸려면 아래에서 다시 검색하세요.`;
    } else if (savedWithoutAddress) {
        noticeText = '등록된 위치가 있어요. 다만 주소가 함께 저장되기 전에 등록된 거라 어떤 주소인지 표시할 수가 없어요. 아래에서 다시 검색해 저장하면 주소까지 함께 기록돼요.';
    } else {
        noticeText = '위치 권한을 허용하지 않았다면, 여기에 주소를 등록해두면 그 주소 기준으로 거리순 정렬을 이용할 수 있어요.';
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/*
             * 부모 gap과 중복되는 안내의 아래 여백은 제거한다.
             */}
            <div style={{ ...styles.securityNotice, marginBottom: 0 }}>
                <Text style={{ fontSize: fontSize.xs, color: colors.text.secondary }}>
                    {noticeText}
                </Text>
            </div>
            {/* 주소를 선택하기 전 검색어는 폼 값에 들어오지 않아요. */}
            <Form
                form={form}
                onFinish={onFinish}
                onChangeCapture={markEdited}
                layout="vertical"
                requiredMark={false}
                scrollToFirstError={SCROLL_TO_FIRST_ERROR}
                initialValues={savedAddress}
            >
                {/*
                 * 주소 세 필드를 함께 다루되 선택 정보인 상세주소는 필수로 강제하지 않는다.
                 */}
                <Form.Item name="address" rules={VALIDATION_RULES.address} style={{ marginBottom: 12 }}>
                    <AddressSearch
                        zipCode={edit ? (watchedZipCode ?? '') : savedAddress.zipCode}
                        addressDetail={edit ? (watchedAddressDetail ?? '') : savedAddress.addressDetail}
                        onMeta={(meta) => {
                            markEdited();
                            setSelection(Number.isFinite(meta.latitude) && Number.isFinite(meta.longitude)
                                ? { latitude: meta.latitude, longitude: meta.longitude } : null);
                            form.setFieldsValue({ zipCode: meta.zipCode ?? '', addressDetail: meta.addressDetail ?? '' });
                        }}
                        onDetailChange={(v) => form.setFieldsValue({ addressDetail: v })}
                        placeholder="도로명 또는 지번 주소를 검색하세요"
                    />
                </Form.Item>
                <Form.Item name="zipCode" hidden><Input /></Form.Item>
                <Form.Item name="addressDetail" hidden><Input /></Form.Item>
                <Form.Item noStyle shouldUpdate>
                    {({ getFieldValue }) => (
                        <Button variant="primary" htmlType="submit" loading={loading} block disabled={loading ||
                            unchanged(getFieldValue('address'), getFieldValue('zipCode'), getFieldValue('addressDetail'))}>
                            위치 저장
                        </Button>
                    )}
                </Form.Item>
            </Form>
        </div>
    );
};

export default LocationTab;
