import { useState } from 'react';
import { Form } from 'antd';
import StoreOnboarding from '../../components/store/StoreOnboarding';
import { useStoreForm, useImagePreview } from '../../hooks';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useAuthStore from '../../store/useAuthStore';
import useMyStores from '../../hooks/useMyStores';
import StoreOnboardingSkeleton from '../../components/store/StoreOnboardingSkeleton';
import { DataState, PageContainer } from '../../components/common';
import LoadingStatus from '../../components/common/LoadingStatus';
import TextLink from '../../components/common/TextLink';
import useMemberPlan from '../../hooks/useMemberPlan';
import PlanDialog, { PlanViewButton } from '../../components/member/PlanDialog';

const atStoreLimit = plan => plan?.business && typeof plan.storeLimit === 'number' && plan.registeredStores >= plan.storeLimit;

const StoreRegister = () => {
    const personal = useAuthStore(state => state.user?.role === 'USER');
    useDocumentTitle(personal ? '무료 공간 등록' : '가게 등록');
    return personal ? <PersonalRegistration /> : <RegistrationForm />;
};

function PersonalRegistration() {
    const { stores, loading, error, refetch, refetching } = useMyStores();
    if (loading) return (
        <LoadingStatus as="section" className="reserve-route-skeleton reserve-route-skeleton--store-form"
            aria-label="내 공간을 불러오는 중" aria-busy="true">
            <div aria-hidden="true" inert><StoreOnboardingSkeleton personalRegistration /></div>
        </LoadingStatus>
    );
    if (error || stores.length > 0) {
        const existingSpace = stores.some(store => store.personalRegistration);
        return <PageContainer size="lg" paddingTop="32px">
            <DataState state={error ? 'error' : 'empty'} kind="store" subject="내 공간" error={error}
                title={error ? undefined : '일반 회원은 공간을 한 곳만 등록할 수 있어요.'}
                onRetry={error ? refetch : undefined} retrying={refetching}
                action={error ? undefined : <TextLink to="/my-stores">{existingSpace ? '내 공간 관리' : '등록한 가게 확인'}</TextLink>} />
        </PageContainer>;
    }
    return <RegistrationForm personalRegistration onPersonalConflict={refetch} />;
}

const RegistrationForm = ({ personalRegistration = false, onPersonalConflict }) => {
    const [form] = Form.useForm();
    const { handlePreview, previewNode, suppressLinkNavigation } = useImagePreview();
    const planQuery = useMemberPlan(!personalRegistration);
    const { data: plan } = planQuery;
    const [planOpen, setPlanOpen] = useState(false);
    const limited = !personalRegistration && atStoreLimit(plan);
    const showLimitAfterConflict = async () => {
        if (personalRegistration) {
            await onPersonalConflict();
            return false;
        }
        const result = await planQuery.refetch();
        if (!atStoreLimit(result.data)) return false;
        setPlanOpen(true);
        return true;
    };

    // 비즈니스 로직을 useStoreForm hook에 위임
    const {
        loading,
        mainImage,
        detailImages,
        handleSubmit,
        handleMainImageChange,
        handleDetailImagesChange,
        draftState,
        handleValuesChange,
        saveDraftNow,
    } = useStoreForm({ mode: 'create', form, onRegistrationConflict: showLimitAfterConflict });

    return (
        <>
            <StoreOnboarding
                personalRegistration={personalRegistration}
                form={form}
                onSubmit={values => limited ? setPlanOpen(true) : handleSubmit(values)}
                loading={loading}
                mainImage={mainImage}
                detailImages={detailImages}
                onMainImageChange={handleMainImageChange}
                onDetailImagesChange={handleDetailImagesChange}
                onPreview={handlePreview}
                onPreviewClickCapture={suppressLinkNavigation}
                onValuesChange={handleValuesChange}
                onSaveDraft={saveDraftNow}
                draftState={draftState}
                planNotice={limited && <div className="reserve-plan-registration">
                    <p className="reserve-plan-description" role="status">가게 {plan.registeredStores}곳 등록 · 한도 {plan.storeLimit}곳에 도달했어요.</p>
                    <PlanViewButton open={planOpen} onClick={() => setPlanOpen(true)} />
                </div>}
            />
            {!personalRegistration && plan?.business && <PlanDialog open={planOpen} onClose={() => setPlanOpen(false)} plan={plan} atLimit={limited} />}
            
            {/* 이미지 미리보기 모달 */}
            {previewNode}
        </>
    );
};

export default StoreRegister;
