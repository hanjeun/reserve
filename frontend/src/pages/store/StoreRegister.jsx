import { useState } from 'react';
import { Form } from 'antd';
import StoreOnboarding from '../../components/store/StoreOnboarding';
import { useStoreForm, useImagePreview } from '../../hooks';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMemberPlan from '../../hooks/useMemberPlan';
import PlanDialog, { PlanViewButton } from '../../components/member/PlanDialog';

const atStoreLimit = plan => plan?.business && typeof plan.storeLimit === 'number' && plan.registeredStores >= plan.storeLimit;

const StoreRegister = () => {
    useDocumentTitle('가게 등록');
    const [form] = Form.useForm();
    const { handlePreview, previewNode, suppressLinkNavigation } = useImagePreview();
    const planQuery = useMemberPlan();
    const { data: plan } = planQuery;
    const [planOpen, setPlanOpen] = useState(false);
    const limited = atStoreLimit(plan);
    const showLimitAfterConflict = async () => {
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
            {plan?.business && <PlanDialog open={planOpen} onClose={() => setPlanOpen(false)} plan={plan} atLimit={limited} />}
            
            {/* 이미지 미리보기 모달 */}
            {previewNode}
        </>
    );
};

export default StoreRegister;
