import Field from './StoreFormSkeletonField';
import PageContainer from '../common/PageContainer';
import { SkeletonPageTitle as PageTitle } from '../common/PageTypography';
import SkeletonText from '../common/SkeletonText';
import Bone from '../common/Bone';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { SERVICE_DOMAIN_OPTIONS } from '../../constants';
import { BOOKING_OPTIONS } from './onboarding/questionOptions';
import { STORE_FORM_DENSITY_VARS, storeFormFrame } from './storeFormFrame';
import { STORE_EDIT_SECTIONS, STORE_EDIT_SELECTION_HELP, PERSONAL_STORE_NOTICE, personalStoreSections } from '../../utils/storeOnboarding';
import { heights, radius } from '../../styles/tokens';

function ScheduleFields({ bookingType }) {
    return <>
        <Field label="영업 시간" />
        {bookingType === 'SLOT' && <Field label="브레이크 타임" />}
        <Field label="정기 휴무" control="check" hint="선택하지 않으면 매일 운영해요." />
        <Field label="운영 기간" hint="비워두면 계속 운영해요." />
        <Field label="임시 휴무일" />
        <Field label="우리동네 배지 기준" control="select" hint="0이면 우리동네 배지를 표시하지 않아요." />
    </>;
}

export default function StoreOnboardingSkeleton({ mode = 'create', personalRegistration = false, scheduleType }) {
    const { container, isMobile } = storeFormFrame(useWindowWidth());
    const edit = mode === 'edit';
    const schedule = edit && personalRegistration && Boolean(scheduleType);
    const sections = personalRegistration ? personalStoreSections(STORE_EDIT_SECTIONS) : STORE_EDIT_SECTIONS;
    const choices = personalRegistration ? BOOKING_OPTIONS : SERVICE_DOMAIN_OPTIONS;
    const title = personalRegistration ? '손님이 무엇을 선택하면 되나요?' : '어떤 가게를 운영하시나요?';
    const controlHeight = isMobile ? 'var(--reserve-store-form-control-height, 44px)' : heights.input;
    const buttonHeight = isMobile ? 'var(--reserve-store-form-control-height, 44px)' : heights.buttonLg;
    const buttonRadius = isMobile ? 'var(--reserve-store-form-control-radius, 10px)' : radius.xl;
    return <PageContainer {...container} className="reserve-store-form-page reserve-onboarding-page" style={STORE_FORM_DENSITY_VARS}>
        <div className="reserve-onboarding-shell">
            <PageTitle level={1} className="reserve-onboarding-heading">{schedule ? '언제 공간을 운영하시나요?' : edit ? '무엇을 수정하시겠어요?' : title}</PageTitle>
            {personalRegistration && !schedule && <p className="reserve-onboarding-help"><SkeletonText>{PERSONAL_STORE_NOTICE}</SkeletonText></p>}
            <div className="reserve-store-form reserve-store-form-skeleton">
                {schedule ? <ScheduleFields bookingType={scheduleType} /> : edit ? <div className="reserve-onboarding-edit-selection">
                    <p className="reserve-onboarding-help"><SkeletonText>{STORE_EDIT_SELECTION_HELP}</SkeletonText></p>
                    <div className="reserve-service-domain-picker" aria-hidden="true">
                        {sections.map(section => <div className="reserve-service-domain-option" key={section.value}>
                            <span className="reserve-service-domain-option__media"><Bone width={56} height={56} borderRadius="50%" /></span>
                            <span className="reserve-service-domain-option__label"><Bone width={section.label.length * 14} height={20} /></span>
                        </div>)}
                    </div>
                </div> : <>
                    <div className="reserve-store-form-skeleton-label"><SkeletonText>{personalRegistration ? '예약 방식' : '서비스 분야'}</SkeletonText></div>
                    <div className="reserve-service-domain-picker" style={{ '--reserve-choice-columns': choices.length, marginBottom: personalRegistration ? 0 : undefined }} aria-hidden="true">
                        {choices.map(option => <div className="reserve-service-domain-option" key={option.value}>
                            <span className="reserve-service-domain-option__media"><Bone width={56} height={56} borderRadius="50%" /></span>
                            <span className="reserve-service-domain-option__label"><Bone width={(option.shortLabel || option.label).length * 14} height={20} /></span>
                        </div>)}
                    </div>
                    {personalRegistration && <p className="reserve-onboarding-choice-description">
                        <SkeletonText>{BOOKING_OPTIONS[0].description}</SkeletonText>
                    </p>}
                    <div className="reserve-store-form-skeleton-label"><SkeletonText>{personalRegistration ? '시간 선택 간격' : '업종'}</SkeletonText></div>
                    <Bone height={controlHeight} />
                    {!personalRegistration && <p className="reserve-onboarding-help"><SkeletonText>필라테스, 네일샵, 한식 등</SkeletonText></p>}
                </>}
                <div className="reserve-store-form-actions" style={{ marginTop: 32 }} aria-hidden="true">
                    <div className="reserve-store-draft-toggle" style={{ pointerEvents: 'none' }}>
                        <SkeletonText>자동 임시저장 꺼짐</SkeletonText>
                    </div>
                    <div style={{ display: 'flex', gap: 12 }}>
                        <Bone height={buttonHeight} borderRadius={buttonRadius} style={{ flex: '1 1 0', minWidth: 0 }} />
                        <Bone height={buttonHeight} borderRadius={buttonRadius} style={{ flex: '1 1 0', minWidth: 0 }} />
                    </div>
                </div>
            </div>
        </div>
    </PageContainer>;
}
