import { useEffect } from 'react';
import { Form } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import StoreOnboarding from './StoreOnboarding';
import { buildStoreFormData } from '../../utils/form';
import { requestRegistrationStepBack } from '../../utils/storeRegistrationNavigation';
import { createLoadingPresentation, LoadingPresentationContext } from '../layout/loadingPresentation';

vi.mock('../../hooks', () => ({ useWindowWidth: () => 1100 }));
vi.mock('./StoreDetailPreview', () => ({ default: ({ store, infoContent, device }) => <section aria-label={store.personalRegistration ? '공간 상세 미리보기' : '가게 상세 미리보기'} data-device={device}>
    <p>상세 미리보기: {store.name}</p>{infoContent}
</section> }));
vi.mock('./StoreForm/AddressSearch', () => ({ default: ({ id, value, onChange }) => <input id={id} value={value || ''} onChange={onChange} /> }));
vi.mock('./StoreForm/StoreImages', () => {
    const ValueInput = ({ value = '', onChange }) => <input aria-label="대표 이미지 검증 값" value={value} onChange={onChange} />;
    return { default: ({ mainImageRequired }) => <Form.Item name="mainImage" rules={mainImageRequired ? [{ required: true, message: '대표 이미지를 등록해주세요' }] : []}><ValueInput /></Form.Item> };
});
const submit = vi.fn();
const draft = vi.fn();
const changes = vi.fn();
const complete = {
    serviceDomain: 'FOOD', category: '한식', name: '예약 가게', address: '서울특별시 강남구 테헤란로 1', phone: '02-1234-5678',
    times: [dayjs('2026-10-08T09:00:00'), dayjs('2026-10-08T18:00:00')], mainImage: 'uploaded',
};
function Harness({ restored, mode = 'create', initialValues, personalRegistration = false }) {
    const [form] = Form.useForm();
    useEffect(() => { if (restored) form.setFieldsValue(restored); }, [form, restored]);
    return <StoreOnboarding mode={mode} personalRegistration={personalRegistration} form={form} initialValues={initialValues} onSubmit={submit} onSaveDraft={draft} onValuesChange={changes} />;
}
beforeEach(() => { submit.mockReset(); draft.mockReset(); changes.mockReset(); });
const currentQuestion = () => within(document.querySelector('.reserve-onboarding-step:not([hidden])'));
const actions = () => within(document.querySelector('.reserve-store-form-actions'));

it('일반 회원의 사업자 초안에서 유료 질문을 건너뛰고 무료 예약 조건만 제출해요', async () => {
    const restored = { ...complete, _onboardingStep: 'deposit', _onboardingHistory: ['industry', 'service'],
        reservationEnabled: false, waitingIntakeMode: 'BOTH', noShowDeposit: 5000, _depositEnabled: true,
        allowLatePayment: true, emailNotificationEnabled: true, autoApprovalEnabled: false, autoCompletionEnabled: false };
    render(<Harness personalRegistration restored={restored} />);
    await screen.findByRole('heading', { name: '손님이 무엇을 선택하면 되나요?' });
    expect(screen.getByText('일반 회원은 무료 예약을 받는 공간 한 곳만 등록할 수 있어요.')).toBeInTheDocument();
    expect(currentQuestion().getByRole('button', { name: '시간대' })).toBeVisible();
    expect(requestRegistrationStepBack()).toBe(false);
    const advance = async title => {
        fireEvent.click(actions().getByRole('button', { name: '다음' }));
        await screen.findByRole('heading', { level: 1, name: title });
    };
    await advance('언제 공간을 운영하시나요?');
    await advance('예약을 어떤 규칙으로 받을까요?');
    for (const field of ['예약 자동 승인', '이용 자동 완료', '예약 알림 메일']) {
        expect(currentQuestion().queryByLabelText(field)).toBeNull();
    }
    await advance('손님에게 공간을 소개해주세요.');
    expect(currentQuestion().getByText('주소와 연락처는 공간 상세에 공개돼요.')).toBeInTheDocument();
    await advance('손님에게 이렇게 보여요.');
    const preview = within(await screen.findByRole('region', { name: '공간 상세 미리보기' }));
    expect(preview.getByText('공간')).toBeInTheDocument();
    expect(preview.getByRole('button', { name: '공간 이름 수정' })).toBeInTheDocument();
    for (const field of ['업종', '접수 방식', '웨이팅', '노쇼 예약금', '예약 승인', '이용 완료', '예약 알림 메일']) {
        expect(preview.queryByRole('button', { name: field + ' 수정' })).toBeNull();
    }
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(actions().getByRole('button', { name: '등록 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0]).toMatchObject({
        serviceDomain: 'POPUP', category: '공간', reservationEnabled: true, waitingIntakeMode: 'OFF', noShowDeposit: 0,
        allowLatePayment: false, autoApprovalEnabled: true, autoCompletionEnabled: true, emailNotificationEnabled: false,
    });
});

it('일반 회원이 수정할 때 예약·일정·규칙·소개만 선택하고 유료 초안을 복원하지 않아요', async () => {
    render(<Harness personalRegistration mode="edit" initialValues={{ ...complete, _onboardingStep: 'refund', noShowDeposit: 5000 }} />);
    await screen.findByRole('heading', { name: '무엇을 수정하시겠어요?' });
    expect(currentQuestion().getAllByRole('button')).toHaveLength(4);
    for (const name of ['예약 방식', '영업 일정', '예약 접수 규칙', '소개·사진']) {
        expect(currentQuestion().getByRole('button', { name })).toBeVisible();
    }
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    await screen.findByRole('region', { name: '공간 상세 미리보기' });
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0]).toMatchObject({ serviceDomain: 'POPUP', noShowDeposit: 0, emailNotificationEnabled: false });
});

it('서비스 분야를 오른쪽·왼쪽으로 바꾸면 업종 글자의 전환 방향도 뒤집어요', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    const motions = [];
    const animate = vi.fn(function (frames) {
        const motion = { cancel: vi.fn(), playState: 'running', pending: false };
        if (this.closest('.reserve-rolling-form-input')) motions.push({ frames, motion });
        return motion;
    });
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
        render(<Harness />);
        fireEvent.click(currentQuestion().getByRole('button', { name: '맛집 · 카페' }));
        await waitFor(() => expect(currentQuestion().getByLabelText('업종')).toHaveValue('맛집 · 카페'));
        fireEvent.click(currentQuestion().getByRole('button', { name: '공연 · 클래스' }));
        await waitFor(() => expect(currentQuestion().getByLabelText('업종')).toHaveValue('공연 · 클래스'));
        expect(motions).toHaveLength(1);
        expect(motions[0].frames.map(frame => frame.transform)).toEqual(['translateY(-100%)', 'translateY(0%)']);
        act(() => motions[0].motion.onfinish());
        fireEvent.click(currentQuestion().getByRole('button', { name: '뷰티 · 클리닉' }));
        await waitFor(() => expect(currentQuestion().getByLabelText('업종')).toHaveValue('뷰티 · 클리닉'));
        expect(motions).toHaveLength(2);
        expect(motions[1].frames.map(frame => frame.transform)).toEqual(['translateY(0%)', 'translateY(-100%)']);
    } finally {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, 'animate', descriptor);
        else delete HTMLElement.prototype.animate;
    }
});

it.each(['document', 'skeleton', 'cached'])('leaves the initial %s entrance to the route and preserves question transitions', async phase => {
    const presentation = createLoadingPresentation('form-entry', { documentEntry: phase === 'document' });
    if (phase === 'skeleton') presentation.markSkeletonShown();
    const { container } = render(<LoadingPresentationContext.Provider value={presentation}><Harness /></LoadingPresentationContext.Provider>);
    expect(container.querySelector('.reserve-onboarding-page')).toHaveAttribute('data-step-motion', 'false');
    fireEvent.click(currentQuestion().getByRole('button', { name: '맛집 · 카페' }));
    fireEvent.click(actions().getByRole('button', { name: '다음' }));
    await screen.findByRole('heading', { level: 1, name: '손님을 어떻게 받고 싶으세요?' });
    expect(container.querySelector('.reserve-onboarding-page')).not.toHaveAttribute('data-step-motion');
    expect(submit).not.toHaveBeenCalled();
});

it('validates one question at a time, skips booking for waiting-only and never submits an intermediate step', async () => {
    render(<Harness />);
    const next = actions().getByRole('button', { name: '다음' });
    fireEvent.click(next);
    await screen.findByText('서비스 분야를 선택해주세요.');
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(currentQuestion().getByRole('button', { name: '맛집 · 카페' }));
    await waitFor(() => expect(currentQuestion().getByLabelText('업종')).toHaveValue('맛집 · 카페'));
    fireEvent.click(next);
    await screen.findByRole('heading', { level: 1, name: '손님을 어떻게 받고 싶으세요?' });
    fireEvent.click(currentQuestion().getByRole('button', { name: '웨이팅' }));
    fireEvent.click(next);
    await screen.findByRole('heading', { level: 1, name: '웨이팅은 어디에서 접수할까요?' });
    expect(screen.queryByRole('heading', { name: '손님이 무엇을 선택하면 되나요?' })).toBeNull();
    fireEvent.click(actions().getByRole('button', { name: '임시저장' }));
    expect(draft).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
});

it('restores the saved step and submits only the final registered values, without charging a waiting-only deposit', async () => {
    render(<Harness restored={{ ...complete, _onboardingStep: 'review', reservationEnabled: false, waitingIntakeMode: 'BOTH', noShowDeposit: 10000 }} />);
    await screen.findByRole('heading', { level: 1, name: '손님에게 이렇게 보여요.' });
    await screen.findByText('상세 미리보기: 예약 가게');
    fireEvent.click(actions().getByRole('button', { name: '등록 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const data = buildStoreFormData(submit.mock.calls[0][0]);
    expect(data.get('reservationEnabled')).toBe('false');
    expect(data.get('waitingIntakeMode')).toBe('BOTH');
    expect(data.get('noShowDeposit')).toBe('0');
    expect(data.get('_onboardingStep')).toBeNull();
    expect(data.get('name')).toBe('예약 가게');
});

it('entering the preview and implicit form submission cannot create a store', async () => {
    render(<Harness restored={{ ...complete, _onboardingStep: 'identity' }} />);
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    fireEvent.click(actions().getByRole('button', { name: '다음' }));
    await screen.findByText('상세 미리보기: 예약 가게');
    const confirm = actions().getByRole('button', { name: '등록 완료' });
    await act(async () => { fireEvent.submit(confirm.closest('form')); });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
});

it('keeps one registration request in flight even when the final action is clicked repeatedly', async () => {
    let completeRequest;
    const pending = new Promise(resolve => { completeRequest = resolve; });
    submit.mockImplementationOnce(() => pending);
    render(<Harness restored={{ ...complete, _onboardingStep: 'review' }} />);
    await screen.findByText('상세 미리보기: 예약 가게');
    const confirm = actions().getByRole('button', { name: '등록 완료' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    fireEvent.click(confirm);
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => { completeRequest(); await pending; });
});

it('keeps restored values when moving back and directs final validation to the question that needs correction', async () => {
    render(<Harness restored={{ ...complete, phone: '', _onboardingStep: 'review' }} />);
    await screen.findByRole('heading', { level: 1, name: '손님에게 이렇게 보여요.' });
    fireEvent.click(actions().getByRole('button', { name: '등록 완료' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    expect(screen.getByLabelText('가게 이름')).toHaveValue('예약 가게');
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('연락처'), { target: { value: '02-5555-5555' } });
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 이렇게 보여요.' });
    fireEvent.click(screen.getByRole('button', { name: '연락처 수정' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    expect(screen.getByLabelText('연락처')).toHaveValue('02-5555-5555');
});

it('edits empty and inactive fields inside the preview and returns with the changed values and selected device', async () => {
    render(<Harness restored={{ ...complete, phone: '', _onboardingStep: 'review', _onboardingPreviewDevice: 'pc' }} />);
    const preview = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    const editContact = within(preview).getByRole('button', { name: '연락처 수정' });
    expect(editContact.parentElement).toHaveTextContent('작성 안 됨');
    const editWaiting = within(preview).getByRole('button', { name: '웨이팅 수정' });
    expect(editWaiting.parentElement).toHaveTextContent('사용 안 함');
    expect(within(preview).getByRole('button', { name: '임시 휴무일 수정' }).parentElement).toHaveTextContent('없음');
    fireEvent.click(editWaiting);
    await screen.findByRole('heading', { level: 1, name: '손님을 어떻게 받고 싶으세요?' });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    const returned = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(within(returned).getByRole('button', { name: '연락처 수정' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    fireEvent.change(screen.getByLabelText('연락처'), { target: { value: '02-5555-5555' } });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    const updated = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    expect(within(updated).getByText('02-5555-5555')).toBeInTheDocument();
    expect(updated).toHaveAttribute('data-device', 'pc');
    expect(submit).not.toHaveBeenCalled();
});

it('starts editing with the stored values and returns from a selected question without saving the store', async () => {
    render(<Harness mode="edit" initialValues={{ ...complete, bookingDeadlineHours: 0 }} />);
    await screen.findByRole('heading', { level: 1, name: '무엇을 수정하시겠어요?' });
    expect(screen.queryByRole('button', { name: '수정 완료' })).toBeNull();
    expect(changes).not.toHaveBeenCalled();
    fireEvent.click(currentQuestion().getByRole('button', { name: '소개·사진' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    expect(screen.getByLabelText('가게 이름')).toHaveValue('예약 가게');
    fireEvent.change(screen.getByLabelText('연락처'), { target: { value: '02-5555-5555' } });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    await screen.findByRole('heading', { level: 1, name: '무엇을 수정하시겠어요?' });
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    const preview = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    expect(within(preview).getByText('02-5555-5555')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '등록할 내용' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole('button', { name: '연락처 수정' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    await screen.findByRole('heading', { level: 1, name: '무엇을 수정하시겠어요?' });
    act(() => { expect(requestRegistrationStepBack()).toBe(false); });
    expect(submit).not.toHaveBeenCalled();
});

it('preserves inactive editing settings and optional photos and only submits after explicit final confirmation', async () => {
    render(<Harness mode="edit" initialValues={{ ...complete, mainImage: undefined, bookingDeadlineHours: 0,
        reservationEnabled: false, waitingIntakeMode: 'OFF', noShowDeposit: 10000, nearbyRadiusKm: 0 }} />);
    await screen.findByRole('heading', { level: 1, name: '무엇을 수정하시겠어요?' });
    fireEvent.click(currentQuestion().getByRole('button', { name: '접수 방식' }));
    await screen.findByRole('heading', { level: 1, name: '손님을 어떻게 받고 싶으세요?' });
    expect(currentQuestion().getByRole('button', { name: '접수 중지' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    const confirm = actions().getByRole('button', { name: '수정 완료' });
    await act(async () => { fireEvent.submit(confirm.closest('form')); });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const data = buildStoreFormData(submit.mock.calls[0][0]);
    expect(data.get('reservationEnabled')).toBe('false');
    expect(data.get('waitingIntakeMode')).toBe('OFF');
    expect(data.get('noShowDeposit')).toBe('10000');
    expect(data.get('nearbyRadiusKm')).toBe('0');
    expect(data.get('_onboardingStep')).toBeNull();
});

it('keeps final edit validation and returns to the preview after correcting a field', async () => {
    render(<Harness mode="edit" initialValues={{ ...complete, phone: '', bookingDeadlineHours: 0 }} />);
    await screen.findByRole('heading', { level: 1, name: '무엇을 수정하시겠어요?' });
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await screen.findByRole('heading', { level: 1, name: '손님에게 가게를 소개해주세요.' });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('연락처'), { target: { value: '02-5555-5555' } });
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0].phone).toBe('02-5555-5555');
});

it('saves a free reservation edit with no cutoff or inactive payment and refund inputs', async () => {
    render(<Harness mode="edit" initialValues={{ ...complete, _onboardingStep: 'review', bookingDeadlineHours: null,
        noShowDeposit: 0, allowLatePayment: true, paymentTimeoutMinutes: undefined, fullRefundDays: undefined,
        partialRefundDays: undefined, partialRefundRate: undefined }} />);
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0][0]).toMatchObject({ noShowDeposit: 0, allowLatePayment: false, bookingDeadlineHours: 0 });
});

it('moves payment timing into its own question and keeps the stored timeout when the branch is hidden', async () => {
    render(<Harness mode="edit" initialValues={{ ...complete, noShowDeposit: 3000, allowLatePayment: false, paymentTimeoutMinutes: 60 }} />);
    await screen.findByRole('button', { name: '노쇼 예약금·결제' });
    fireEvent.click(currentQuestion().getByRole('button', { name: '노쇼 예약금·결제' }));
    await screen.findByRole('heading', { level: 1, name: '노쇼 예약금을 설정하실 건가요?' });
    expect(screen.getByLabelText('결제 마감')).toBeVisible();
    fireEvent.click(currentQuestion().getByRole('radio', { name: '나중 결제도 허용' }));
    await waitFor(() => expect(screen.getByLabelText('결제 마감')).not.toBeVisible());
    expect(screen.getByText(/미결제만을 이유로 자동 취소하지 않아요/)).toBeInTheDocument();
    fireEvent.click(currentQuestion().getByRole('radio', { name: '신청할 때 결제' }));
    await waitFor(() => expect(screen.getByLabelText('결제 마감')).toBeVisible());
    fireEvent.click(actions().getByRole('button', { name: '미리보기' }));
    const preview = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    expect(within(preview).getByText('3,000원 (신청할 때 결제)')).toBeInTheDocument();
    expect(within(preview).getByText('예약 신청 후 1시간 이내 미결제 대기 예약 자동 취소')).toBeInTheDocument();
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0][0]).toMatchObject({ noShowDeposit: 3000, allowLatePayment: false, paymentTimeoutMinutes: 60 });
});

it('routes a cutoff preview edit to booking rules and returns without losing a holiday or period', async () => {
    const period = [dayjs('2026-10-01'), dayjs('2026-12-31')];
    const holidays = [dayjs('2026-11-01')];
    render(<Harness mode="edit" initialValues={{ ...complete, _onboardingStep: 'review', operatingPeriod: period, closedDates: holidays }} />);
    const preview = await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(within(preview).getByRole('button', { name: '예약 마감 수정' }));
    const heading = await screen.findByRole('heading', { level: 1, name: '예약을 어떤 규칙으로 받을까요?' });
    expect(heading).toHaveFocus();
    expect(heading.closest('.reserve-onboarding-page')).not.toHaveAttribute('data-step-motion', 'false');
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    await screen.findByRole('region', { name: '가게 상세 미리보기' });
    fireEvent.click(actions().getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const data = buildStoreFormData(submit.mock.calls[0][0]);
    expect(data.get('closeDate')).toBe('2026-12-31');
    expect(data.getAll('closedDates')).toEqual(['2026-11-01']);
});

it('내 공간의 일정 수정은 기존 편집 단계에서 열리고 뒤로 가면 수정 목록으로 돌아가요', async () => {
    render(<Harness personalRegistration mode="edit" initialValues={{ ...complete,
        _onboardingStep: 'operation', _onboardingHistory: ['selection'] }} />);
    await screen.findByRole('heading', { name: '언제 공간을 운영하시나요?' });
    act(() => { expect(requestRegistrationStepBack()).toBe(true); });
    await screen.findByRole('heading', { name: '무엇을 수정하시겠어요?' });
    expect(currentQuestion().getAllByRole('button')).toHaveLength(4);
    expect(submit).not.toHaveBeenCalled();
});

it('지정 시각의 하위 입력은 닫는 동안 조작을 막고 다시 열면 날짜를 유지해요', async () => {
    const initialValues = { ...complete, _onboardingStep: 'booking-policy', bookingOpeningDate: dayjs('2027-04-19') };
    const question = opening => <Harness personalRegistration mode="edit" initialValues={initialValues}
        restored={{ bookingOpeningMode: opening }} />;
    const { rerender } = render(question('IMMEDIATE'));
    expect(screen.queryByLabelText('오픈 날짜')).toBeNull();
    rerender(question('SCHEDULED'));
    const date = await screen.findByLabelText('오픈 날짜');
    const fields = date.closest('[data-onboarding-fields="bookingOpening"]');
    expect(fields).toHaveClass('reserve-collapse-motion');
    expect(fields).not.toHaveAttribute('inert');
    expect(fields).toHaveTextContent('적용할 방문일');
    const text = date.textContent;
    expect(text).toContain('2027');
    rerender(question('IMMEDIATE'));
    await waitFor(() => expect(fields).toHaveAttribute('inert'));
    expect(fields).toHaveAttribute('data-closing');
    await waitFor(() => expect(fields).not.toBeInTheDocument());
    rerender(question('SCHEDULED'));
    expect(await screen.findByLabelText('오픈 날짜')).toHaveTextContent(text);
});

it('시간대와 회차 전환은 입력을 그대로 유지하고 접힌 필드는 초점을 받지 않아요', async () => {
    render(<Harness personalRegistration initialValues={{ ...complete, bookingType: 'SLOT' }} />);
    const interval = await screen.findByLabelText('시간 선택 간격');
    const fields = interval.closest('[data-onboarding-fields="slotInterval"]');
    fireEvent.click(currentQuestion().getByRole('button', { name: '회차제' }));
    await waitFor(() => expect(fields).toHaveAttribute('inert'));
    await waitFor(() => expect(fields).toHaveAttribute('hidden'));
    expect(screen.getByLabelText('회차 시각')).toBeVisible();
    fireEvent.click(currentQuestion().getByRole('button', { name: '시간대' }));
    expect(screen.getByLabelText('시간 선택 간격')).toBe(interval);
    await waitFor(() => expect(fields).not.toHaveAttribute('inert'));
    expect(interval).toBeVisible();
});
