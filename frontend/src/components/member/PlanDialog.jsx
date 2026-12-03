import PropTypes from 'prop-types';
import ResponsiveModal from '../common/ResponsiveModal';
import IconTool from '../common/IconTool';
import { SparkleOutlined } from '../common/icons';

export function PlanViewButton({ open, onClick }) {
    return <IconTool label="플랜 보기" icon={<SparkleOutlined aria-hidden="true" />} expanded={open} onClick={onClick} />;
}

PlanViewButton.propTypes = { open: PropTypes.bool, onClick: PropTypes.func.isRequired };

export default function PlanDialog({ open, onClose, plan, atLimit = false }) {
    return <ResponsiveModal title="플랜 보기" open={open} onCancel={onClose} footer={null} mobileSize="content">
        {atLimit && <p role="status">등록한 가게가 {plan.registeredStores}곳이에요. 현재 요금제는 {plan.storeLimit}곳까지 등록할 수 있어요.</p>}
        <div className="reserve-plan-comparison">
            <section className="reserve-plan-card" aria-label="무료 플랜">
                <h3>무료</h3><p>{plan.business ? `가게 ${plan.freeStoreLimit}곳 등록` : '예약·웨이팅·리뷰'}</p>
            </section>
            <section className="reserve-plan-card" aria-label="프로 플랜">
                <h3>프로</h3><p>프로 배지{plan.business && ` · 가게 ${plan.proStoreLimit}곳 등록`}</p>
            </section>
        </div>
        {plan.business && <p className="reserve-plan-description">{plan.unlimitedStoreRegistration
            ? '관리자 계정은 가게 등록 한도가 없어요.'
            : '프로가 만료되면 무료 한도를 적용해요. 등록한 가게와 기존 예약은 계속 관리할 수 있어요.'}</p>}
    </ResponsiveModal>;
}

PlanDialog.propTypes = { open: PropTypes.bool, onClose: PropTypes.func, plan: PropTypes.object.isRequired, atLimit: PropTypes.bool };
