import PropTypes from 'prop-types';
import Bone from './Bone';
import IconToolSkeleton from './IconToolSkeleton';
import { SkeletonPageTitle } from './PageTypography';

// 모듈·데이터 로딩에서 같은 배치를 사용하며 상태 알림은 호출부가 담당한다.
export default function BenefitDetailSkeleton({ preview = false, ...props }) {
    return (
        <section className="reserve-benefits-page reserve-benefit-detail" {...props}>
            <header className="reserve-benefits-heading" aria-hidden="true"><div>
                <SkeletonPageTitle level={preview ? 2 : 1}>가게 소식 제목</SkeletonPageTitle>
                <div className="reserve-benefit-heading-row">
                    <div className="reserve-benefit-byline">
                        <div className="reserve-benefits-text-link"><Bone width={74} /></div>
                        <div className="reserve-benefit-byline-date-skeleton"><Bone width={84} height={12} /></div>
                    </div>
                    {!preview && <div className="reserve-benefit-detail-actions">
                        <IconToolSkeleton /><IconToolSkeleton /><IconToolSkeleton />
                    </div>}
                </div>
            </div></header>
            <div className="reserve-benefit-detail-image reserve-benefit-detail-image-skeleton" aria-hidden="true">
                <Bone height="100%" borderRadius={0} />
            </div>
            <div className="reserve-benefit-detail-content reserve-benefit-detail-copy-skeleton" aria-hidden="true">
                <Bone width="90%" />
                <Bone width="80%" />
            </div>
        </section>
    );
}
BenefitDetailSkeleton.propTypes = { preview: PropTypes.bool };
