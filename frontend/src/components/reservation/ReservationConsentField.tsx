import { useEffect, useLayoutEffect, type MouseEvent } from 'react';
import { Checkbox, Form, Typography, type CheckboxProps } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigationType } from 'react-router-dom';
import api from '../../api/axios';
import { reservationKeys } from '../../hooks/queryKeys';
import useAuthStore from '../../store/useAuthStore';
import Button from '../common/Button';
import FieldRequirement from '../common/FieldRequirement';
import TextLink from '../common/TextLink';

import type { ReservationWrite } from '../../utils/reservationIdentity';

type Consent = Partial<NonNullable<ReservationWrite['legalConsent']>>;
type Notice = { enabled: boolean; version: string; hash: string; details?: { personalRegistration?: boolean } };
type Props = { storeId: string | number; disabled?: boolean; noticeInNewTab?: boolean; onReadyChange?: (ready: boolean) => void;
    groupRef?: React.Ref<HTMLDivElement> };
type FormOwner = { member: number; revision: number };
type Choice = Pick<Props, 'storeId' | 'noticeInNewTab' | 'groupRef'> & { value?: Consent; onChange?: (value: Consent) => void;
    notice?: Notice; pending: boolean; failed: boolean; retry: () => void; onViewNotice: (event: MouseEvent<HTMLAnchorElement>) => void };
type Values = Record<string, unknown> & { legalConsent?: Consent };
let pendingReturn: FormOwner & { key: string; createdAt: number; values: Values } | null = null;

function ConsentChoice({ value, onChange, notice, pending, failed, retry, storeId, onViewNotice, noticeInNewTab, groupRef }: Choice) {
    const personal = notice?.details?.personalRegistration;
    const ready = notice?.enabled && !pending && !failed;
    const choice = (key: 'privacyAccepted' | 'conditionsAccepted'): CheckboxProps['onChange'] => event => {
        if (!notice || !ready) return;
        onChange?.({
            ...(value?.noticeHash === notice.hash ? value : {}), version: notice.version, noticeHash: notice.hash, [key]: event.target.checked,
        });
    };
    const matches = value?.noticeHash === notice?.hash;
    const linkProps = noticeInNewTab ? { target: '_blank', rel: 'noopener' } : {};
    return <>
        {pending || failed ? <div className="reserve-reservation-consent-status">
            <Typography.Text type="secondary">{failed ? '예약 안내를 불러오지 못했어요.' : '예약 안내를 확인하고 있어요.'}</Typography.Text>
            {failed && <Button variant="ghost-sm" onClick={retry}>다시 불러오기</Button>}
        </div> : <>
            <div ref={groupRef} className="reserve-reservation-consent">
                <Checkbox checked={matches && Boolean(value?.conditionsAccepted)} disabled={!ready} onChange={choice('conditionsAccepted')}>
                    <FieldRequirement required /> <TextLink to={`/reservation-notice/${storeId}#conditions`} onClick={onViewNotice} {...linkProps}>{personal ? '예약·취소 조건' : '예약·취소·환불 조건'}</TextLink>을 확인했어요.
                </Checkbox>
                <Checkbox checked={matches && Boolean(value?.privacyAccepted)} disabled={!ready} onChange={choice('privacyAccepted')}>
                    <FieldRequirement required /> <TextLink to={`/reservation-notice/${storeId}#sharing`} onClick={onViewNotice} {...linkProps}>{personal ? '개인정보 처리 안내' : '가게에 예약 정보를 제공'}</TextLink>{personal ? '를 확인했어요.' : '하는 데 동의해요.'}
                </Checkbox>
            </div>
        </>}
    </>;
}

function ConsentQueryField({ storeId, member, revision, noticeInNewTab, onReadyChange, groupRef }: Props & FormOwner) {
    const form = Form.useFormInstance<Values>();
    const consent: Consent | undefined = Form.useWatch('legalConsent', form);
    const location = useLocation();
    const navigationType = useNavigationType();
    useLayoutEffect(() => {
        const saved = pendingReturn;
        if (!saved || saved.member !== member || saved.revision !== revision || Date.now() - saved.createdAt > 600_000) { pendingReturn = null; return undefined; }
        if (navigationType !== 'POP' || saved.key !== location.key) return undefined;
        const frame = requestAnimationFrame(() => {
            if (pendingReturn !== saved) return;
            pendingReturn = null;
            form.setFieldsValue(saved.values);
        });
        return () => cancelAnimationFrame(frame);
    }, [form, location.key, member, navigationType, revision]);
    const viewNotice = (event: MouseEvent<HTMLAnchorElement>) => {
        event.stopPropagation();
        if (noticeInNewTab) return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // 약관 왕복 동안만 입력을 메모리에 두고 다른 계정·기록에는 복원하지 않아요.
        pendingReturn = { member, revision, key: location.key, createdAt: Date.now(), values: form.getFieldsValue(true) };
    };
    const query = useQuery({
        queryKey: reservationKeys.consent(member, revision, storeId),
        queryFn: ({ signal }) => api.get<Notice>('/api/reservations/notices/' + storeId, { signal }),
        enabled: true,
        staleTime: 30_000, retry: false,
    });
    const consentComplete = Boolean(query.data?.enabled && !query.isPending && !query.isError
        && consent?.conditionsAccepted && consent?.privacyAccepted && consent.noticeHash === query.data.hash);
    useEffect(() => {
        if (consentComplete && form.getFieldError('legalConsent').length)
            form.setFields([{ name: 'legalConsent', errors: [] }]);
    }, [consentComplete, form]);
    const ready = query.data?.enabled === false && !query.isError || consentComplete;
    useEffect(() => { onReadyChange?.(ready); }, [onReadyChange, ready]);
    if (query.data?.enabled === false) return null;
    return <Form.Item name="legalConsent" validateTrigger={[]} rules={[{ validator: (_, value: Consent | undefined) => {
        if (query.isPending || query.isError || !query.data?.enabled) return Promise.reject(new Error('예약 안내를 먼저 확인해주세요.'));
        if (!value?.privacyAccepted || !value?.conditionsAccepted || value.noticeHash !== query.data.hash)
            return Promise.reject(new Error(query.data.details?.personalRegistration
                ? '예약 조건과 개인정보 처리 안내를 확인해주세요.' : '예약 조건과 개인정보 제공 안내를 확인하고 동의해주세요.'));
        return Promise.resolve();
    } }]}>
        <ConsentChoice notice={query.data} pending={query.isPending} failed={query.isError} retry={() => query.refetch()} storeId={storeId}
            onViewNotice={viewNotice} noticeInNewTab={noticeInNewTab} groupRef={groupRef} />
    </Form.Item>;
}
export default function ReservationConsentField({ storeId, disabled = false, noticeInNewTab = false, onReadyChange, groupRef }: Props) {
    const member = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    return disabled || !member || !storeId ? null : <ConsentQueryField storeId={storeId} member={member} revision={revision}
        noticeInNewTab={noticeInNewTab} onReadyChange={onReadyChange} groupRef={groupRef} />;
}
