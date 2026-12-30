import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Checkbox, Typography } from 'antd';
import { Button, PageContainer, SegmentedControl } from '../../components/common';
import { PageDescription, PageTitle } from '../../components/common/PageTypography';
import FieldRequirement from '../../components/common/FieldRequirement';
import PreferenceSwitch from '../../components/common/PreferenceSwitch';
import VerificationTime from '../../components/common/VerificationTime';
import myPageStyles from '../../components/member/myPageStyles';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { colors, fontSize } from '../../styles/tokens';
import SignupAgreements from './SignupAgreements';
import { advance, initialPreview, type LocationSource, type Preview, type PreviewAction } from './consentPreviewState';

const methods = [{ value: 'email', label: '이메일' }, { value: 'social', label: '소셜 로그인' }] as const;
const sources = [{ value: 'device', label: '현재 위치' }, { value: 'saved', label: '저장한 위치' }] as const;
const place = (source: LocationSource) => source === 'device' ? '현재 위치' : '저장한 위치';
const titles = {
    age: '연령 확인', agreements: '서비스 이용 동의', letter: '보호자 메일', review: '법정대리인 확인',
    verify: '가입 인증', member: '모의 가입 완료', location: '위치 이용 동의',
    notice: '2년 정기 메일 시연', settings: '모의 수신 설정',
    declined: '보호자가 동의하지 않았어요', expired: '동의 요청이 만료됐어요',
    unverified: '법정대리인 관계 검토를 중단했어요', withdrawn: '동의를 철회했어요',
};
const locationMessage = {
    declined: '보호자가 위치 이용에 동의하지 않았어요.',
    expired: '위치 이용 동의 요청이 만료됐어요.',
    unverified: '위치 이용을 위한 법정대리인 관계 검토를 중단했어요.',
    withdrawn: '위치 이용 동의를 철회했어요.',
};
type StepProps = { state: Preview; act: (action: PreviewAction) => void };

// ConsentNoticeWorker의 안내문에 합성 동의일과 첫 안내 가능일을 적용해요.
function ConsentNotice({ act }: Pick<StepProps, 'act'>) {
    return <>
        <Typography.Text type="secondary">예시 날짜 · 2026년 12월 2일</Typography.Text>
        <Typography.Text strong>[RESERVE] 광고성 이메일 수신동의 확인 안내</Typography.Text>
        <Typography.Text style={{ lineHeight: 1.7, wordBreak: 'keep-all' }}>
            2025년 1월 1일에 RESERVE의 광고성 이메일 수신에 동의하셨어요.<br />
            수신동의를 유지하려면 별도 조치가 필요하지 않아요.<br /><br />
            마이페이지 → 내 정보 수정 → 설정에서<br />
            ‘이메일 마케팅 수신’을 끄면 동의가 철회돼요.
        </Typography.Text>
        <div className="reserve-login-actions">
            <Button block variant="secondary" onClick={() => act({ type: 'back' })}>돌아가기</Button>
            <Button block variant="secondary" onClick={() => act({ type: 'openSettings' })}>메일 수신 설정</Button>
        </div>
    </>;
}

function GuardianEmail({ state, act }: StepProps) {
    const [consent, setConsent] = useState(false);
    const [marketing, setMarketing] = useState(false);
    const joining = state.purpose === 'join';
    return <>
        <Typography.Text type="secondary">받는 사람 · guardian@example.test</Typography.Text>
        <Typography.Text strong>RESERVE {joining ? '회원가입' : '위치 이용'} 동의 요청</Typography.Text>
        <div style={{ lineHeight: 1.7, wordBreak: 'keep-all' }}>
            {joining
                ? '가입과 예약 관리를 위해 아동의 이름과 이메일 주소를 탈퇴할 때까지 이용해요. 동의하지 않으면 가입이 진행되지 않아요.'
                : state.source === 'device'
                    ? '아동의 현재 위치를 서버에 보내 거리를 계산해요. 거절해도 지역을 직접 고를 수 있어요.'
                    : '아동의 계정에 저장된 위치로 거리를 계산해요. 거절해도 지역을 직접 고를 수 있어요.'}
            {joining && state.choices.marketing && ' 광고 이메일은 별도 동의가 있을 때만 철회나 탈퇴 전까지 보내요.'}
        </div>
        <Checkbox checked={consent} onChange={event => setConsent(event.target.checked)}>
            <FieldRequirement required /> 법정대리인으로서 {joining ? '가입과 개인정보 이용' : place(state.source) + ' 이용'}에 동의해요.
        </Checkbox>
        {joining && state.choices.marketing && <Checkbox checked={marketing} onChange={event => setMarketing(event.target.checked)}>
            <FieldRequirement /> 광고성 이메일 수신에 동의해요.
        </Checkbox>}
        <div className="reserve-login-actions">
            <Button block variant="secondary" onClick={() => act({ type: 'decline' })}>동의 거절</Button>
            <Button block variant="primary" disabled={!consent} onClick={() => act({ type: 'reply', consent, marketing })}>동의 회신</Button>
        </div>
    </>;
}

function Review({ state, act }: StepProps) {
    const [identity, setIdentity] = useState(false);
    const [relationship, setRelationship] = useState(false);
    return <>
        <Typography.Text>보호자의 {state.purpose === 'join' ? '가입' : place(state.source) + ' 이용'} 동의 회신을 받았어요.</Typography.Text>
        <Typography.Text type="secondary">아래 두 항목은 검토 결과를 가정한 거예요.</Typography.Text>
        <Checkbox checked={identity} onChange={e => setIdentity(e.target.checked)}>회신자 본인 확인</Checkbox>
        <Checkbox checked={relationship} onChange={e => setRelationship(e.target.checked)}>아동과 법정대리인 관계 확인</Checkbox>
        <div className="reserve-login-actions">
            <Button block variant="secondary" onClick={() => act({ type: 'decline' })}>검토 중단</Button>
            <Button block variant="primary" disabled={!identity || !relationship}
                onClick={() => act({ type: 'approve', identity, relationship })}>{state.purpose === 'join' ? '인증 단계로' : '위치 이용하기'}</Button>
        </div>
    </>;
}

function Step({ state, act }: StepProps) {
    switch (state.stage) {
        case 'age':
            return <>
                <SegmentedControl options={methods} aria-label="가입 방법" value={state.social ? 'social' : 'email'}
                    onChange={value => act({ type: 'method', social: value === 'social' })} />
                <Typography.Text>생년월일은 저장하지 않아요.</Typography.Text>
                <div className="reserve-login-actions">
                    <Button block variant="secondary" onClick={() => act({ type: 'age', age: '14plus' })}>만 14세 이상</Button>
                    <Button block variant="secondary" onClick={() => act({ type: 'age', age: 'under14' })}>만 14세 미만</Button>
                </div>
            </>;
        case 'agreements':
            return <>
                <Typography.Text>{state.age === 'under14' ? '보호자가 허락해야 가입할 수 있어요. 광고 메일은 받지 않아도 돼요.'
                    : '광고 메일을 받지 않아도 가입할 수 있어요.'}</Typography.Text>
                <SignupAgreements value={state.choices} social={state.social} onChange={value => act({ type: 'choices', value })} disabled={false} />
                <Button block variant="primary" disabled={!state.choices.terms || !state.choices.privacy}
                    onClick={() => act({ type: 'continue' })}>{state.age === 'under14' ? '보호자 동의 요청' : '인증 단계로'}</Button>
            </>;
        case 'letter': return <GuardianEmail state={state} act={act} />;
        case 'review': return <Review state={state} act={act} />;
        case 'verify':
            return <>
                <Typography.Text>{state.age === 'under14' ? '보호자 동의와 관계 검토가 끝났어요.' : '만 14세 이상을 선택했어요. 나이는 직접 입력한 정보예요.'}</Typography.Text>
                <Button block variant="primary" onClick={() => act({ type: 'continue' })}>{state.social ? '소셜 로그인 시연' : '이메일 인증 시연'}</Button>
            </>;
        case 'member':
            return <>
                <Typography.Text>{state.social ? '소셜' : '이메일'} 가입 · {state.age === 'under14' ? '만 14세 미만' : '만 14세 이상'}</Typography.Text>
                <Typography.Text role="status">광고성 이메일 · {state.optedOut ? '수신 거부 완료' : state.marketing ? '수신 동의' : '미동의'}</Typography.Text>
                {state.marketing && <div className="reserve-login-actions">
                    <Button block variant="secondary" onClick={() => act({ type: 'openNotice' })}>정기 메일 보기</Button>
                    <Button block variant="secondary" onClick={() => act({ type: 'openSettings' })}>메일 수신 설정</Button>
                </div>}
                <Typography.Text>{place(state.source)} · {state.location ? '이용 동의' : '미사용'}</Typography.Text>
                {state.locationReason && <Typography.Text role="status">{locationMessage[state.locationReason]}</Typography.Text>}
            </>;
        case 'notice': return <ConsentNotice act={act} />;
        case 'settings':
            return <>
                <Typography.Text type="secondary">마이페이지 → 내 정보 수정 → 설정</Typography.Text>
                <div style={myPageStyles.notifRow}>
                    <Typography.Text strong>이메일 마케팅 수신</Typography.Text>
                    <PreferenceSwitch size="small" aria-label="이메일 마케팅 수신" checked={state.marketing}
                        onChange={(checked: boolean) => { if (!checked) act({ type: 'unsubscribe' }); }} />
                </div>
            </>;
        case 'location':
            return <>
                <SegmentedControl options={sources} aria-label="거리순 기준" value={state.source}
                    onChange={value => act({ type: 'source', source: value === 'saved' ? 'saved' : 'device' })} />
                <Typography.Text>{state.source === 'device'
                    ? '현재 위치를 서버로 보내 거리를 계산해요. 기기에서 허용하지 않아도 저장한 위치를 대신 쓰지 않아요.'
                    : '기기에 위치를 요청하지 않고, 계정에 저장한 위치를 기준으로 거리를 계산해요.'}
                    {' '}거절해도 지역을 고를 수 있어요.
                    {state.age === 'under14' && ' 보호자 동의도 필요해요.'}</Typography.Text>
                <div className="reserve-login-actions">
                    <Button block variant="secondary" onClick={() => act({ type: 'decline' })}>지역 직접 선택</Button>
                    <Button block variant="primary" onClick={() => act({ type: 'continue' })}>{state.age === 'under14' ? '동의하고 요청' : '위치 이용 동의'}</Button>
                </div>
            </>;
        default:
            return <Typography.Text>다시 시도하려면 처음부터 확인해주세요.</Typography.Text>;
    }
}

export default function SignupConsentPreview() {
    useDocumentTitle('가입 동의 시연');
    const [state, dispatch] = useReducer(advance, initialPreview);
    const header = useRef<HTMLDivElement>(null);
    const { stage, deadline, request } = state;
    const act = (action: PreviewAction) => dispatch({ ...action, request, now: Date.now() });

    useEffect(() => {
        if (!deadline) return;
        const check = () => dispatch({ type: 'clock', request, now: Date.now() });
        const timer = window.setTimeout(check, Math.max(0, deadline - Date.now()));
        document.addEventListener('visibilitychange', check);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', check);
        };
    }, [request, deadline]);
    useLayoutEffect(() => {
        if (!request) return;
        // 이전 단계의 스크롤이 남으면 다음 제목이 고정 헤더에 가려져요.
        header.current?.focus({ preventScroll: true });
        if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
    }, [request]);

    return <PageContainer size="sm" paddingTop="60px">
        <div style={{ maxWidth: 400, margin: '0 auto', display: 'grid', gap: 16 }}>
            <div ref={header} tabIndex={-1}>
                <PageTitle>{titles[stage]}</PageTitle>
                <PageDescription style={{ fontSize: fontSize.sm, color: colors.text.secondary }}>
                    로컬 시연 · 실제 가입, 메일 발송, 위치 조회는 없어요.
                </PageDescription>
            </div>
            <Step state={state} act={act} />
            {deadline > 0 && <>
                <VerificationTime text="시연용 요청 기한은 30분이에요." warning={false} />
                <div className="reserve-login-actions">
                    <Button block variant="ghost" onClick={() => act({ type: 'expire' })}>만료 시연</Button>
                    <Button block variant="ghost" onClick={() => act({ type: 'withdraw' })}>동의 철회</Button>
                </div>
            </>}
            {stage !== 'age' && <div className="reserve-login-actions">
                {stage === 'member' && (state.location
                    ? <Button block variant="secondary" onClick={() => act({ type: 'withdraw' })}>위치 동의 철회</Button>
                    : <Button block variant="primary" onClick={() => act({ type: 'requestLocation' })}>거리순 이용 시연</Button>)}
                {stage === 'settings' && <Button block variant="secondary" onClick={() => act({ type: 'back' })}>돌아가기</Button>}
                <Button block variant="ghost" onClick={() => act({ type: 'reset' })}>처음부터</Button>
            </div>}
        </div>
    </PageContainer>;
}
