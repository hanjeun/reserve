import LoadingStatus from './LoadingStatus';
import Bone from './Bone';

/** 코드 청크/데이터 로딩 모두 같은 가게 소식 행을 사용한다. */
export default function BenefitListSkeleton() {
    return <LoadingStatus className="reserve-benefit-list" aria-label="가게 소식을 불러오는 중" aria-busy="true">
        {[1, 2, 3, 4, 5, 6].map(key => <div className="reserve-benefit-row reserve-benefit-row--standard reserve-benefit-row--skeleton" key={key} aria-hidden="true">
            <div className="reserve-benefit-media"><Bone height="100%" borderRadius={0} /></div>
            <div className="reserve-benefit-row-copy">
                <Bone width="52%" height="calc(var(--reserve-benefit-description-size) * 1.5)" />
                <Bone width="72%" height="calc(var(--reserve-benefit-store-size) * 1.3)" />
                <div className="reserve-benefit-title-badge">
                    <Bone width={96} height="calc(var(--reserve-benefit-ticket-size) * 1.4)" />
                </div>
            </div>
        </div>)}
    </LoadingStatus>;
}
