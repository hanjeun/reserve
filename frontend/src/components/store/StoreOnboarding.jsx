import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Form, Input } from 'antd';
import { PageContainer, PageTitle } from '../common';
import Bone from '../common/Bone';
import StoreFormActions from './StoreForm/StoreFormActions';
import StoreEditSelection from './StoreEditSelection';
import { IndustryQuestion, ServiceQuestion, BookingQuestion, WaitingQuestion, OperationQuestion, BookingPolicyQuestion, DepositQuestion, RefundQuestion, IdentityQuestion, RegistrationSummary } from './StoreOnboardingFields';
import { STORE_FORM_DENSITY_VARS, storeFormFrame } from './storeFormFrame';
import { useWindowWidth } from '../../hooks';
import useReducedMotion from '../../hooks/useReducedMotion';
import {
    PERSONAL_STORE_NOTICE, PERSONAL_STORE_SETTINGS, STORE_ONBOARDING_DEFAULTS, STORE_ONBOARDING_DOMAINS, allowsPersonalStep,
    onboardingSteps, onboardingPreviewStore, onboardingFieldDomain, normalizeOnboardingSubmission, personalStoreValues,
} from '../../utils/storeOnboarding';
import { REGISTRATION_BACK_EVENT } from '../../utils/storeRegistrationNavigation';

const StoreDetailPreview = lazy(() => import('./StoreDetailPreview'));
const EMPTY_IMAGES = [];
const QUESTIONS = { industry: IndustryQuestion, service: ServiceQuestion, booking: BookingQuestion, waiting: WaitingQuestion,
    operation: OperationQuestion, 'booking-policy': BookingPolicyQuestion, deposit: DepositQuestion, refund: RefundQuestion, identity: IdentityQuestion };
const navigationValues = values => ({
    _onboardingStep: values._onboardingStep,
    _onboardingHistory: values._onboardingHistory,
    _onboardingPreviewDevice: values._onboardingPreviewDevice,
    reservationEnabled: values.reservationEnabled,
    waitingIntakeMode: values.waitingIntakeMode,
    noShowDeposit: values.noShowDeposit,
    _depositEnabled: values._depositEnabled,
});

const personalNavigation = values => ({
    ...navigationValues(values),
    ...Object.fromEntries(Object.keys(PERSONAL_STORE_SETTINGS).map(key => [key, values[key]])),
});

function usePreviewImages(mainImage, detailImages) {
    const [urls, setUrls] = useState([]);
    useEffect(() => {
        const created = [];
        const next = [...mainImage, ...detailImages].map(file => {
            if (file.originFileObj instanceof Blob) {
                const url = URL.createObjectURL(file.originFileObj);
                created.push(url);
                return url;
            }
            return file.url || file.existingUrl || file.preview;
        }).filter(Boolean);
        const frame = requestAnimationFrame(() => setUrls(next));
        return () => { cancelAnimationFrame(frame); created.forEach(url => URL.revokeObjectURL(url)); };
    }, [mainImage, detailImages]);
    return urls;
}

/* 등록과 항목별 수정은 질문·명시적 제출·계정별 초안 경계를 공유한다. */
export default function StoreOnboarding({ mode = 'create', personalRegistration = false, form, formRef, initialValues, originalStore,
    onSubmit, loading = false, mainImage = EMPTY_IMAGES,
    detailImages = EMPTY_IMAGES, onValuesChange, onSaveDraft, draftState, planNotice, ...images }) {
    const firstStep = mode === 'edit' ? 'selection' : personalRegistration ? 'booking' : 'industry';
    const withDefaults = useCallback(input => {
        const raw = { ...STORE_ONBOARDING_DEFAULTS, _onboardingStep: firstStep, ...input };
        return personalRegistration ? personalStoreValues(raw, mode) : raw;
    }, [firstStep, mode, personalRegistration]);
    // 매 입력마다 전체 폼을 직렬화하지 않고 텍스트·사진을 각 필드에 유지한다.
    const watched = Form.useWatch(personalRegistration ? personalNavigation : navigationValues, { form, preserve: true });
    const values = withDefaults(watched?._onboardingStep ? watched : initialValues);
    const steps = onboardingSteps(values, mode, personalRegistration);
    useEffect(() => {
        if (!personalRegistration || !watched) return;
        // 처음 구독할 때 비어 있는 이전 값으로 편집 진입 단계나 복원된 초안을 덮지 않는다.
        const current = form.getFieldsValue(true);
        const safe = personalStoreValues(current, mode);
        if (Object.keys(PERSONAL_STORE_SETTINGS).some(key => current[key] !== safe[key])
            || current._onboardingStep !== safe._onboardingStep
            || current._onboardingHistory?.length !== safe._onboardingHistory.length) {
            form.setFieldsValue({ ...PERSONAL_STORE_SETTINGS, _onboardingStep: safe._onboardingStep, _onboardingHistory: safe._onboardingHistory });
        }
    }, [form, mode, personalRegistration, watched]);
    const index = Math.max(0, steps.findIndex(step => step.key === values._onboardingStep));
    const current = steps[index];
    const last = index === steps.length - 1;
    const heading = useRef(null);
    const stepTarget = useRef(null);
    const advancing = useRef(false);
    const [stepChanged, setStepChanged] = useState(false);
    const reducedMotion = useReducedMotion();
    const { container, isMobile } = storeFormFrame(useWindowWidth());
    const imageUrls = usePreviewImages(mainImage, detailImages);
    const reviewValues = last ? withDefaults(form.getFieldsValue(true)) : null;
    const history = Array.isArray(values._onboardingHistory) ? values._onboardingHistory : [];
    const returningToReview = !last && history.at(-1) === 'review';
    const change = useCallback(next => {
        form.setFieldsValue(next);
        onValuesChange?.(next, form.getFieldsValue(true));
    }, [form, onValuesChange]);
    useLayoutEffect(() => {
        if (stepTarget.current?.key !== current.key) return;
        const fromReview = stepTarget.current.fromReview;
        stepTarget.current = null;
        // 긴 미리보기 아래에서 이동해도 문항의 진입 효과가 화면 밖에서 끝나지 않게 한다.
        heading.current?.focus({ preventScroll: true });
        heading.current?.scrollIntoView?.({ behavior: reducedMotion || fromReview ? 'instant' : 'smooth', block: 'start' });
    }, [current.key, reducedMotion]);
    const goTo = useCallback((step, backHistory) => {
        const entered = withDefaults(form.getFieldsValue(true));
        if (!onboardingSteps(entered, mode, personalRegistration).some(item => item.key === step) || entered._onboardingStep === step) return;
        const visited = Array.isArray(entered._onboardingHistory) ? entered._onboardingHistory : [];
        const previous = entered._onboardingStep || firstStep;
        stepTarget.current = { key: step, fromReview: previous === 'review' };
        setStepChanged(true);
        change({ _onboardingStep: step,
            _onboardingHistory: backHistory ?? [...visited, previous].slice(-64) });
    }, [change, firstStep, form, mode, personalRegistration, withDefaults]);
    const editStep = useCallback(step => {
        if (loading || advancing.current) return;
        goTo(step, mode === 'edit' ? [form.getFieldValue('_onboardingStep') === 'review' ? 'review' : 'selection'] : undefined);
    }, [form, goTo, loading, mode]);
    useEffect(() => {
        const previousStep = event => {
            const entered = withDefaults(form.getFieldsValue(true));
            if (mode === 'edit') {
                const step = entered._onboardingStep || 'selection';
                if (step === 'selection') return;
                event.preventDefault();
                const visited = Array.isArray(entered._onboardingHistory) ? entered._onboardingHistory : [];
                const previous = step !== 'review' && visited.at(-1) === 'review' ? 'review' : 'selection';
                if (!loading && !advancing.current) goTo(previous, previous === 'review' ? ['selection'] : []);
                return;
            }
            const activeSteps = onboardingSteps(entered, mode, personalRegistration);
            const activeIndex = Math.max(0, activeSteps.findIndex(step => step.key === entered._onboardingStep));
            const visited = Array.isArray(entered._onboardingHistory) ? [...entered._onboardingHistory] : [];
            let previous;
            while (visited.length && !previous) {
                const candidate = visited.pop();
                if (candidate !== entered._onboardingStep && activeSteps.some(step => step.key === candidate)) previous = candidate;
            }
            previous ??= activeSteps[activeIndex - 1]?.key;
            if (!previous) return;
            event.preventDefault();
            if (!loading && !advancing.current) goTo(previous, visited);
        };
        window.addEventListener(REGISTRATION_BACK_EVENT, previousStep);
        return () => window.removeEventListener(REGISTRATION_BACK_EVENT, previousStep);
    }, [form, goTo, loading, mode, personalRegistration, withDefaults]);
    const revealError = errorFields => requestAnimationFrame(() => {
        const name = errorFields?.[0]?.name?.[0];
        const details = document.getElementById(name)?.closest('details');
        details?.setAttribute('open', '');
    });
    const next = async () => {
        if (advancing.current || loading || last) return;
        advancing.current = true;
        try {
            const entered = withDefaults(form.getFieldsValue(true));
            const activeSteps = onboardingSteps(entered, mode, personalRegistration);
            const activeIndex = Math.max(0, activeSteps.findIndex(step => step.key === entered._onboardingStep));
            await form.validateFields(activeSteps[activeIndex].fields);
            if (mode === 'edit') {
                goTo('review', ['selection']);
                return;
            }
            if (Array.isArray(entered._onboardingHistory) && entered._onboardingHistory.at(-1) === 'review') {
                goTo('review', entered._onboardingHistory.slice(0, -1));
                return;
            }
            const following = activeSteps[activeIndex + 1];
            if (following) goTo(following.key);
        }
        catch (failure) { revealError(failure.errorFields); }
        finally { advancing.current = false; }
    };
    const validationFailed = ({ errorFields }) => {
        const name = errorFields[0]?.name?.[0];
        const step = steps.find(item => item.key === onboardingFieldDomain(name));
        if (step) goTo(step.key, mode === 'edit' ? ['review'] : undefined);
        revealError(errorFields);
    };
    const register = async () => {
        if (advancing.current || loading || !last || form.getFieldValue('_onboardingStep') !== 'review') return;
        advancing.current = true;
        try {
            const submitted = await form.validateFields(onboardingSteps(withDefaults(form.getFieldsValue(true)), mode, personalRegistration).flatMap(step => step.fields));
            if (form.getFieldValue('_onboardingStep') !== 'review') return;
            const allValues = { ...STORE_ONBOARDING_DEFAULTS, ...form.getFieldsValue(true), ...submitted };
            await onSubmit(normalizeOnboardingSubmission(allValues, mode, personalRegistration));
        } catch (failure) {
            if (failure.errorFields) validationFailed(failure);
        } finally { advancing.current = false; }
    };
    return <PageContainer {...container} size={last && !isMobile ? 'xl' : container.size}
        className="reserve-store-form-page reserve-onboarding-page" style={STORE_FORM_DENSITY_VARS}
        data-onboarding-step={current.key}
        data-step-motion={!stepChanged ? 'false' : undefined}>
        <div className="reserve-onboarding-shell">
            <PageTitle key={current.key} level={1} ref={heading} tabIndex={-1} className="reserve-onboarding-heading">{current.title}</PageTitle>
            {planNotice}
            {personalRegistration && index === 0 && <p className="reserve-onboarding-help">{PERSONAL_STORE_NOTICE}</p>}
            <Form form={form} ref={formRef} layout="vertical" requiredMark={false} validateTrigger="onBlur" size="large"
                className="reserve-store-form" initialValues={withDefaults({
                    _onboardingHistory: [], _onboardingPreviewDevice: 'mobile', _onboardingVersion: 2, ...initialValues })}
                onValuesChange={onValuesChange}
                onSubmitCapture={event => event.preventDefault()}
                onKeyDown={event => {
                    if (event.key === 'Enter' && ['INPUT', 'SELECT'].includes(event.target.tagName)) event.preventDefault();
                }}>
                <Form.Item name="_onboardingStep" hidden><Input /></Form.Item>
                {mode === 'edit' && <fieldset disabled={loading} className="reserve-onboarding-step" hidden={current.key !== 'selection'}>
                    <StoreEditSelection personalRegistration={personalRegistration} onSelectStep={editStep} disabled={loading} />
                </fieldset>}
                {STORE_ONBOARDING_DOMAINS.map(domain => {
                    if (personalRegistration && !allowsPersonalStep(domain.key)) return null;
                    const Question = QUESTIONS[domain.key];
                    return <fieldset key={domain.key} disabled={loading} className="reserve-onboarding-step" hidden={current.key !== domain.key}>
                        <Question values={values} change={change} disabled={loading} mode={mode} onEdit={editStep}
                            personalRegistration={personalRegistration}
                            {...(domain.key === 'identity' ? { mainImage, detailImages,
                                mainImagePreview: mainImage.length ? imageUrls[0] : null, ...images } : {})} />
                    </fieldset>;
                })}
                {last && <div className="reserve-onboarding-review">
                    <Suspense fallback={<Bone width="100%" height={380} />}>
                        <StoreDetailPreview store={onboardingPreviewStore(reviewValues, imageUrls, originalStore, personalRegistration)}
                            infoContent={<RegistrationSummary personalRegistration={personalRegistration} values={reviewValues} goTo={editStep} disabled={loading} mode={mode}
                                imageCounts={{ main: mainImage.length, detail: detailImages.length }} />}
                            device={values._onboardingPreviewDevice || 'mobile'}
                            onDeviceChange={device => change({ _onboardingPreviewDevice: device })} />
                    </Suspense>
                </div>}
                <StoreFormActions mode={mode} loading={loading} onSaveDraft={onSaveDraft} draftState={draftState}
                    onNext={last ? undefined : next} nextLabel={mode === 'edit' || returningToReview ? '미리보기' : '다음'} onConfirm={register} />
            </Form>
        </div>
    </PageContainer>;
}
