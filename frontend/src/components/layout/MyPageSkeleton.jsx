import PropTypes from 'prop-types';
import { Divider } from 'antd';
import Bone from '../common/Bone';
import SkeletonText from '../common/SkeletonText';
import PageContainer from '../common/PageContainer';
import PublicProfileSkeleton from '../member/PublicProfileSkeleton';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import useAuthStore from '../../store/useAuthStore';
import { hasAdminAccess, hasOwnerAccess } from '../../constants/roles';
import { breakpoints, colors, radius, shadows } from '../../styles/tokens';
import { normalizeProfileSettingsTab } from '../../utils/feed';

const cardStyle = {
    padding: '20px 24px', background: colors.background.paper,
    border: `1px solid ${colors.border.light}`, borderRadius: radius['2xl'], boxShadow: shadows.card,
};
const gapStyle = { display: 'flex', flexDirection: 'column', gap: 16 };

function NameSkeleton() {
    return <><Bone height={54} borderRadius={12} style={{ marginBottom: 16 }} /><Bone height={56} borderRadius={16} /></>;
}
function LocationSkeleton({ user }) {
    return <div style={{ ...gapStyle, gap: 12 }}><div style={{ padding: '8px 12px' }}><Bone width="100%" height={12} /><Bone width="85%" height={12} style={{ marginTop: 6 }} /></div>
        <Bone height={54} borderRadius={16} />
        {user?.locationAddress && <div style={{ display: 'flex', gap: 8 }}>
            {user.locationZipCode && <Bone width={82} height={54} borderRadius={16} />}
            <Bone height={54} borderRadius={16} style={{ flex: 1, minWidth: 0 }} />
        </div>}
        <Bone height={56} borderRadius={16} /></div>;
}
LocationSkeleton.propTypes = { user: PropTypes.object };
function BusinessSkeleton({ user }) {
    if (user?.role === 'BUSINESS') return <div style={gapStyle}><Bone height={70} borderRadius={16} /><Bone height={74} borderRadius={16} /></div>;
    return <div style={{ ...gapStyle, gap: 10 }}><Bone height={36} borderRadius={12} />
        {['name', 'number', 'memo'].map(key => <Bone key={key} height={44} borderRadius={12} />)}
        <Bone height={100} borderRadius={12} /><Bone height={46} borderRadius={16} /></div>;
}
BusinessSkeleton.propTypes = { user: PropTypes.object };
const TAB_SKELETONS = { name: NameSkeleton, profile: PublicProfileSkeleton, location: LocationSkeleton, business: BusinessSkeleton };

// 이미 복원한 계정의 역할·로그인 방식으로 실제 마이페이지에 있는 탭과 설정 자리만 표시한다.
export default function MyPageSkeleton({ search = '' }) {
    const isPC = useWindowWidth() >= breakpoints.tablet;
    const user = useAuthStore(state => state.user);
    const tabs = [
        ['name', '이름'], ['profile', '프로필'], ['location', '위치'],
        ...(!hasAdminAccess(user?.role) ? [['business', '사업자']] : []),
    ];
    const requested = normalizeProfileSettingsTab(new URLSearchParams(search).get('tab'));
    const activeTab = tabs.some(([key]) => key === requested) ? requested : 'name';
    const TabSkeleton = TAB_SKELETONS[activeTab];
    const securitySection = <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, marginTop: isPC ? 24 : 0 }}>
        <SkeletonText style={{ marginBottom: 16 }}>로그인 및 보안</SkeletonText>
        {[0, 1, 2, 3].map(row => <Bone key={row} height={44} style={{ marginBottom: 12 }} />)}
        <Divider />
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Bone width="50%" height={32} /><Bone width={72} height={36} borderRadius={12} />
        </div>
    </div>;
    return <PageContainer size={isPC ? 'lg' : 'sm'} paddingTop="48px">
        <div className="reserve-my-page-skeleton-grid" style={{ display: 'flex', flexDirection: isPC ? 'row' : 'column', gap: 32, alignItems: 'flex-start' }}>
            <div style={{ flex: isPC ? '1 1 420px' : undefined, width: '100%', minWidth: 0 }}>
                <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, display: 'flex', gap: 16, alignItems: 'center', marginBottom: 24 }}>
                    <Bone width={56} height={56} borderRadius="50%" />
                    <div style={{ ...gapStyle, gap: 8, flex: 1, minWidth: 0 }}><Bone width="55%" height={22} /><Bone width="85%" /></div>
                </div>
                <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, padding: 20 }}>
                    <Bone width={104} height={24} style={{ marginBottom: 16 }} />
                    <div className="reserve-route-panel-tabs reserve-member-edit-tabs" aria-hidden="true">
                        <div className="reserve-route-panel-tabs-list">
                            {tabs.map(([key, label]) => <span key={key} className={`reserve-route-panel-tab${key === activeTab ? ' is-active' : ''}`}>
                                <SkeletonText>{label}</SkeletonText>
                            </span>)}
                        </div>
                    </div>
                    <TabSkeleton user={user} />
                </div>
                <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, ...gapStyle, marginTop: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <SkeletonText>요금제 관리</SkeletonText><Bone width={44} height={44} />
                    </div>
                    <Bone height={44} />
                </div>
                {isPC && securitySection}
            </div>
            <div style={{ ...gapStyle, gap: 32, flex: isPC ? '1 1 300px' : undefined, width: '100%', minWidth: isPC ? 280 : 0, maxWidth: isPC ? 420 : undefined }}>
                <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, ...gapStyle }}>
                    <SkeletonText style={{ alignSelf: 'start' }}>디자인</SkeletonText>
                    <Bone height={44} borderRadius={16} />
                    <Bone height={44} borderRadius={16} />
                    <div style={{ display: 'flex', gap: 12 }}>
                        <Bone width="calc(50% - 6px)" height={54} borderRadius={12} />
                        <Bone width="calc(50% - 6px)" height={54} borderRadius={12} />
                    </div>
                    <SkeletonText style={{ alignSelf: 'start' }}>모달 등장 효과</SkeletonText>
                    <Bone width="60%" height={44} borderRadius={16} />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                        <SkeletonText>계절 효과</SkeletonText>
                        <Bone width={28} height={16} borderRadius={100} />
                    </div>
                </div>
                <div className="reserve-my-page-skeleton-card" style={{ ...cardStyle, ...gapStyle }}>
                    <Bone width={88} height={24} />
                    <Bone height={38} /><Bone height={38} />
                </div>
                {hasOwnerAccess(user?.role) && <div className="reserve-my-page-skeleton-card" style={cardStyle}>
                    <Bone width={96} height={24} style={{ marginBottom: 16 }} />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '8px 0' }}>
                        <div style={{ ...gapStyle, gap: 6, flex: 1, minWidth: 0 }}><Bone width={90} height={13} /><Bone width="90%" height={12} /></div>
                        <Bone width={28} height={16} borderRadius={100} />
                    </div>
                    <Bone height={36} />
                </div>}
                {!isPC && securitySection}
            </div>
        </div>
    </PageContainer>;
}
MyPageSkeleton.propTypes = { search: PropTypes.string };
