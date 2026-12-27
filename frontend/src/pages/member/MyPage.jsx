import useMemberWithdrawal from '../../hooks/useMemberWithdrawal';
import useMemberPlan from '../../hooks/useMemberPlan';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Typography, Divider, Tabs } from 'antd';
import { UserOutlined, ShopOutlined, EnvironmentOutlined, IdcardOutlined, SettingOutlined, MoreOutlined } from '../../components/common/icons';
import { PageContainer, Button, Avatar } from '../../components/common';
import { useLocation, useSearchParams } from 'react-router-dom';
import useAnchorScroll from '../legal/useTermsAnchorScroll';
import useInputModality from '../../hooks/useInputModality';
import useWideCard from '../../hooks/useWideCard';

import useDocumentTitle from '../../hooks/useDocumentTitle';
import { hasAdminAccess, hasOwnerAccess } from '../../constants/roles';

import useAuthStore from '../../store/useAuthStore';

import { colors, fontSize, breakpoints } from '../../styles/tokens';

import NameTab from '../../components/member/NameTab';
import LoginSecuritySection from '../../components/member/LoginSecuritySection';
import WithdrawalRecoveryDialog from '../../components/member/WithdrawalRecoveryDialog';
import LocationTab from '../../components/member/LocationTab';
import BusinessTab from '../../components/member/BusinessTab';
import { NotificationSection, StoreDraftSection, AppearanceSection } from '../../components/member/AccountPreferences';
import styles from '../../components/member/myPageStyles';
import PublicProfileSkeleton from '../../components/member/PublicProfileSkeleton';
import PlanManagement from '../../components/member/PlanManagement';
import IdentityBadges from '../../components/common/IdentityBadges';
import AnimatedContent from '../../components/common/AnimatedContent';
import { GlassPreviewContext } from '../../components/common/glassPreviewContext';
import GlassPreviewFace from '../../components/common/GlassPreviewFace';
import useMyPageGlassPreview from '../../components/member/useMyPageGlassPreview';
import { normalizeProfileSettingsTab } from '../../utils/feed';

const { Text } = Typography;
const PublicProfileTab = lazy(() => import('../../components/member/PublicProfileTab'));
const MyPage = () => {
    const user = useAuthStore(state => state.user);
    const checkAuth = useAuthStore(state => state.checkAuth);
    const planSession = useAuthStore(state => state.sessionRevision);
    useDocumentTitle('마이페이지');
    const { handleDeleteAccount, withdrawChecking, recoveryMounted, recoveryOpen, closeRecovery, finishWithdrawal } = useMemberWithdrawal();
    const [params, setParams] = useSearchParams();
    const { hash } = useLocation();
    useAnchorScroll(['plan']);
    const plan = useMemberPlan();
    // 화면 폭에 따라 결제 카드가 다시 마운트돼도 같은 복귀 주문을 중복 조회하지 않아요.
    const planReturnRef = useRef(null);
    const glass = useMyPageGlassPreview();
    // 터치 뒤에 전달되는 호버가 닫힌 더보기를 다시 열지 않게 해요.
    const touch = useInputModality() === 'touch' || globalThis.matchMedia?.('(pointer: coarse)').matches;

    // 마이페이지 진입 시 항상 최신 user 정보를 서버에서 재조회 (localStorage 캐시 신뢰하지 않음)
    useEffect(() => { void checkAuth(true); }, [checkAuth]);

    const tabItems = [
        {
            key: 'name',
            label: <span className="reserve-member-edit-label"><UserOutlined aria-hidden="true" />이름</span>,
            children: <NameTab user={user} />,
        },
        {
            key: 'profile',
            label: <span className="reserve-member-edit-label"><IdcardOutlined aria-hidden="true" />프로필</span>,
            children: <Suspense fallback={<PublicProfileSkeleton />}><PublicProfileTab /></Suspense>,
        },
        {
            key: 'location',
            label: <span className="reserve-member-edit-label"><EnvironmentOutlined aria-hidden="true" />위치</span>,
            children: <LocationTab user={user} />,
        },
        {
            key: 'settings',
            label: <span className="reserve-member-edit-label"><SettingOutlined aria-hidden="true" />설정</span>,
            children: <>
                <NotificationSection user={user} />
                {hasOwnerAccess(user?.role) && <StoreDraftSection user={user} />}
            </>,
        },
        ...(!hasAdminAccess(user?.role) ? [{
            key: 'business',
            label: <span className="reserve-member-edit-label"><ShopOutlined aria-hidden="true" />사업자</span>,
            children: <BusinessTab user={user} />,
        }] : []),
    ];
    const requestedTab = params.get('tab');
    const normalizedTab = normalizeProfileSettingsTab(requestedTab);
    const activeTab = tabItems.some(item => item.key === normalizedTab) ? normalizedTab : 'name';
    const [initialTab] = useState(activeTab);
    const animatedTabs = tabItems.map(item => ({
        ...item,
        label: glass ? <glass.TabLabel value={item.key} active={activeTab} first={item.key === 'name'}>{item.label}</glass.TabLabel> : item.label,
        children: <AnimatedContent motionKey={activeTab} ready={item.key === activeTab} animateOnMount={item.key !== initialTab}>
            {item.children}
        </AnimatedContent>,
    }));
    useEffect(() => {
        if (requestedTab === activeTab || hash === '#plan' && !requestedTab) return;
        setParams(previous => { const next = new URLSearchParams(previous); next.set('tab', activeTab); return next; }, { replace: true });
    }, [requestedTab, activeTab, setParams, hash]);
    const selectTab = key => setParams(previous => { const next = new URLSearchParams(previous); next.set('tab', key); return next; });

    // 마이페이지는 태블릿부터 두 열로 배치하고 모바일은 한 열을 사용한다.

    const isPC = useWideCard(breakpoints.tablet);

    const securitySection = (
        <LoginSecuritySection user={user} initialPasswordOpen={requestedTab === 'password'}>
            <div style={{ ...styles.notifRow, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 200px' }}>
                    <Text strong style={{ fontSize: fontSize.sm, color: colors.error.main }}>회원 탈퇴</Text>
                    <Text type="secondary" style={{ display: 'block', fontSize: fontSize.xs, marginTop: 2 }}>
                        개인정보는 제거되며 필요한 거래 기록은 비식별 상태로 보존돼요
                    </Text>
                </div>
                <Button variant="danger" size="sm" loading={withdrawChecking} onClick={handleDeleteAccount}
                    style={{ flexShrink: 0, padding: '0 16px', minWidth: 72 }}>
                    탈퇴하기
                </Button>
            </div>
            {recoveryMounted && <WithdrawalRecoveryDialog open={recoveryOpen} onClose={closeRecovery} onWithdrawn={finishWithdrawal} />}
        </LoginSecuritySection>
    );

    const leftColumn = (
        <>
            {/* 프로필 헤더 */}
            <div className="reserve-settings-card" style={styles.profileHeader}>
                <GlassPreviewFace />
                <Avatar src={user?.profileImageUrl || user?.profileImage} size={56} />
                <div>
                    <div className="reserve-account-badged-name" style={{ fontSize: styles.userName.fontSize, lineHeight: styles.userName.lineHeight }}>
                        <Text strong style={styles.userName}>{user?.name}</Text><IdentityBadges badges={plan.data?.badges} />
                    </div>
                    <Text style={styles.userEmail}>{user?.email}</Text>
                    {hasOwnerAccess(user?.role) && (
                        <Text style={styles.userRole}>
                            {user?.role === 'BUSINESS' ? '파트너 사장님' : '시스템 관리자'}
                        </Text>
                    )}
                </div>
            </div>

            {/* 정보 수정 탭 */}
            <section className="reserve-settings-card" style={styles.editCard} aria-label="내 정보 수정">
                <GlassPreviewFace />
                <Text strong style={styles.sectionTitle}>내 정보 수정</Text>
                <Tabs activeKey={activeTab} onChange={selectTab} items={animatedTabs} className="reserve-pill-tabs reserve-member-edit-tabs"
                    more={{ icon: <MoreOutlined aria-label="편집 탭 더보기" />, trigger: touch ? 'click' : 'hover' }}
                    tabBarGutter={8} animated={{ inkBar: true, tabPane: false }} />
            </section>
            {isPC && securitySection}
        </>
    );

    const rightColumn = (
        <>
            <PlanManagement key={`${user?.id}:${planSession}`} query={plan} planReturnRef={planReturnRef} returnedPaymentId={params.get('paymentId')} />

            <Divider />

            {/* 디자인(모양·글꼴) */}
            <AppearanceSection />
        </>
    );

    // 모바일: 같은 카드들을 세로 1열(size="sm", 420px)로 배치한다.
    // 프로필 → 내 정보 수정 → 요금제 → 디자인 → 로그인 및 보안·탈퇴.
    const page = !isPC ? (
        <PageContainer size="sm" paddingTop="48px">
            {leftColumn}
            <Divider />
            {rightColumn}
            <Divider />
            {securitySection}
        </PageContainer>
    ) : (
        <PageContainer size="lg" paddingTop="48px">
            <div className="reserve-my-page-grid" style={styles.pcGrid}>
                <div style={styles.pcLeft}>{leftColumn}</div>
                <div style={styles.pcRight}>{rightColumn}</div>
            </div>
        </PageContainer>
    );
    return import.meta.env.VITE_RESERVE_GLASS_PREVIEW ? <GlassPreviewContext value={glass}>{page}</GlassPreviewContext> : page;
};

export default MyPage;
