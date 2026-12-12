/*
 * 골격은 실제 목록·카드의 행 배치·구분선·간격을 공유하고 물결 효과는 전역 규칙에서 처리한다.
 */

import React from 'react';
import PropTypes from 'prop-types';
import { colors } from '../../styles/tokens';
import Bone from './Bone';
import StoreDetailSkeleton, { ReviewCardSkeleton } from './StoreDetailSkeleton';
import StoreCardSkeleton from './StoreCardSkeleton';

/* 골격 물결 효과는 전역 components-and-forms.css에서만 정의한다. */
/*
 * 항목 순서가 고정된 골격은 안정된 문자열 키를 재사용한다.
 */
const skeletonKeys = (n, prefix = 'sk') => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

/*
 * 고객·사업자의 같은 예약 행 구조는 골격도 공유한다.
 */
const useIsWideRow = (breakpoint = 576) => {
  const [isWide, setIsWide] = React.useState(
    typeof window !== 'undefined' ? window.innerWidth >= breakpoint : true
  );
  React.useEffect(() => {
    const h = () => setIsWide(window.innerWidth >= breakpoint);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, [breakpoint]);
  return isWide;
};

const ReservationRowSkeletonItem = ({ isWide, actionCount, showPrice }) => {
  return (
    <div className={showPrice ? 'reserve-reservation-row-skeleton reserve-reservation-row--priced' : 'reserve-reservation-row-skeleton'}>
      <div className="reserve-reservation-row-main">
        <div className="reserve-reservation-row-skeleton-content">
          <span className="reserve-store-list-row-image"><Bone width="100%" height="100%" /></span>
          <div className="reserve-reservation-row-copy" style={{ flex: 1, overflow: 'hidden' }}>
            <Bone width={isWide ? '35%' : '45%'} height={isWide ? 17 : 15} />
            <Bone width={isWide ? 120 : '50%'} height={13} />
            <div style={{ display: 'flex', gap: 8 }}>
              <Bone width={72} height={12} />
              <Bone width={48} height={12} />
            </div>
          </div>
        </div>
        <div className="reserve-reservation-row-side">
          <Bone width={52} height={15} />
          {showPrice && <Bone width={64} height={15} />}
          {actionCount > 0 && <div className="reserve-reservation-actions reserve-list-row-actions">
            {skeletonKeys(actionCount, 'act').map(key => <Bone key={key} width={40} height={14} borderRadius={4} />)}
          </div>}
        </div>
      </div>
    </div>
  );
};

const ReservationRowSkeletonList = ({ count, actionCount = 2, showPrice = true }) => {
  const isWide = useIsWideRow();
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {skeletonKeys(count, 'row').map((key, i) => (
        <React.Fragment key={key}>
          <ReservationRowSkeletonItem isWide={isWide} actionCount={actionCount} showPrice={showPrice} />
          {i < count - 1 && (
            <div style={{ height: 1, background: colors.border.light }} />
          )}
        </React.Fragment>
      ))}
    </div>
  );
};

/*
 * 로딩 전에는 상태를 모르므로 사업자 예약의 승인 대기 버튼 두 개를 기준으로 공간을 예약한다.
 */
const ReservationCardSkeleton = ({ count = 5 }) => <ReservationRowSkeletonList count={count} actionCount={2} />;

/** MyReservations.jsx(고객 내 예약) 로딩용 — 액션 버튼은 변경/QR/취소 3개. */
const MyReservationCardSkeleton = ({ count = 4, actionCount = 3, showPrice = true }) => (
  <ReservationRowSkeletonList count={count} actionCount={actionCount} showPrice={showPrice} />
);

/** 카드형 예약 목록 로딩용 — 실제 카드의 커버·본문 높이를 먼저 확보한다. */
const ReservationSummaryCardSkeleton = ({ count = 4, showPrice = true }) => (
  <div className="reserve-reservation-card-grid">
    {skeletonKeys(count, 'reservation-card').map((key) => (
      <div key={key} className="reserve-reservation-card-skeleton" aria-hidden="true">
        <div className="reserve-reservation-card-skeleton-cover"><Bone height="100%" borderRadius={0} /></div>
        <div className="reserve-reservation-card-skeleton-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <Bone width="48%" height={18} />
            <Bone width={56} height={16} />
          </div>
          <Bone width="55%" height={13} />
          <Bone width="72%" height={13} />
          <Bone width="32%" height={13} />
          {showPrice && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            <Bone width={64} height={13} />
            <Bone width={72} height={16} />
          </div>}
        </div>
      </div>
    ))}
  </div>
);

ReservationCardSkeleton.propTypes = {
  count: PropTypes.number,
};

MyReservationCardSkeleton.propTypes = {
  count: PropTypes.number,
  actionCount: PropTypes.number,
  showPrice: PropTypes.bool,
};

ReservationSummaryCardSkeleton.propTypes = {
  count: PropTypes.number,
  showPrice: PropTypes.bool,
};

export {
  Bone,
  StoreCardSkeleton,
  ReservationCardSkeleton,
  ReservationSummaryCardSkeleton,
  MyReservationCardSkeleton,
  ReviewCardSkeleton,
  StoreDetailSkeleton,
};
