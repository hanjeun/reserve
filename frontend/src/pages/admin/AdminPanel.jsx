import React, { Suspense, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { lazyPage } from '../../components/layout/publicPageLoader';
import AdminTabRouteSkeleton from '../../components/layout/WorkspaceRouteSkeletons';
import WorkspaceLayout from '../../components/layout/WorkspaceLayout';
import WorkspacePanels from '../../components/layout/WorkspacePanels';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import { ADMIN_WORKSPACE_GROUPS, resolveAdminTab } from '../../constants/workspaces';
import { adminTabSearch, ADMIN_TAB_QUERY_KEYS } from './adminTabQuery';
import useTabQueryMemory from '../../hooks/useTabQueryMemory';
import StoreNewsSkeleton from '../../components/store-news/StoreNewsSkeleton';

const MailboxTab = lazyPage(() => import('../../components/admin/MailboxTab'));
const SupportIntroTab = lazyPage(() => import('../../components/admin/SupportIntroTab'));
const TrashTab = lazyPage(() => import('../../components/admin/TrashTab'));
const AuditLogTab = lazyPage(() => import('../../components/admin/AuditLogTab'));
const DashboardTab = lazyPage(() => import('../../components/admin/DashboardTab'));
const MembersTab = lazyPage(() => import('../../components/admin/MembersTab'));
const StoresAdminTab = lazyPage(() => import('../../components/admin/StoresAdminTab'));
const ReservationsAllTab = lazyPage(() => import('../../components/admin/ReservationsAllTab'));
const AdminAdsTab = lazyPage(() => import('../../components/admin/AdminAdsTab'));
const BusinessVerificationTab = lazyPage(() => import('../../components/admin/BusinessVerificationTab'));
const PaymentOperationsTab = lazyPage(() => import('../../components/admin/PaymentOperationsTab'));
const ReportQueuePanel = lazyPage(() => import('../../components/admin/ReportQueuePanel'));
const BenefitApplicationsPanel = lazyPage(() => import('../../components/admin/BenefitApplicationsPanel'));
const StoreNewsTab = lazyPage(() => import('../../components/business/StoreNewsTab'));
const WithdrawalRecoveryTab = lazyPage(() => import('../../components/admin/WithdrawalRecoveryTab'));

/** 최초 방문 때 마운트하고 메뉴 전환 후에도 관리자 작업을 보존한다. */
export default function AdminPanel() {
    const navigate = useNavigate();
    const navigateWorkspace = useWorkspaceNavigate();
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    const activeTab = resolveAdminTab(params.get('tab'));
    const remembered = useTabQueryMemory(location.pathname, activeTab, location.search, ADMIN_TAB_QUERY_KEYS);
    const hrefFor = key => `?${adminTabSearch(location.search, key, remembered(key))}${location.hash}`;
    useEffect(() => {
        const normalized = adminTabSearch(location.search, activeTab);
        if (normalized !== location.search.replace(/^\?/, '')) navigate({ search: '?' + normalized, hash: location.hash }, { replace: true, state: location.state });
    }, [activeTab, location.search, location.hash, location.state, navigate]);

    const tabItems = [
        { key: 'pending', label: '인증 대기', children: <BusinessVerificationTab mode="pending" /> },
        { key: 'all', label: '인증 전체 목록', children: <BusinessVerificationTab mode="all" /> },
        { key: 'mailbox', label: '메일함', children: <MailboxTab /> },
        { key: 'inquiries', label: '문의 관리', children: <MailboxTab siteInquiries /> },
        { key: 'withdrawal-recovery', label: '복구 신청', children: <WithdrawalRecoveryTab /> },
        { key: 'reports', label: '신고 관리', children: <ReportQueuePanel /> },
        { key: 'benefit-applications', label: '혜택 신청', children: <BenefitApplicationsPanel /> },
        { key: 'chat-intro', label: '채팅 관리', children: <SupportIntroTab /> },
        { key: 'trash', label: '휴지통', children: <TrashTab /> },
        { key: 'audit-logs', label: '시스템 로그', children: <AuditLogTab /> },
        { key: 'dashboard', label: '대시보드', children: <DashboardTab /> },
        { key: 'members', label: '회원 관리', children: <MembersTab /> },
        { key: 'stores-admin', label: '가게 관리', children: <StoresAdminTab /> },
        { key: 'news', label: '내 가게 소식', children: <StoreNewsTab /> },
        { key: 'reservations', label: '전체 예약', children: <ReservationsAllTab /> },
        { key: 'payments', label: '결제 운영', children: <PaymentOperationsTab /> },
        { key: 'ads', label: '광고 관리', children: <AdminAdsTab /> },
    ].map(({ key, label, children }) => ({
        key, label,
        children: <Suspense fallback={key === 'news'
            ? <StoreNewsSkeleton view={params.get('view') === 'cards' ? 'cards' : 'list'} />
            : <AdminTabRouteSkeleton tab={key} search={location.search} />}>{children}</Suspense>,
    }));

    return <WorkspaceLayout title="관리자 패널"
        groups={ADMIN_WORKSPACE_GROUPS} activeKey={activeTab} hrefFor={hrefFor}
        onSelect={key => navigateWorkspace(hrefFor(key))}>
        <WorkspacePanels activeKey={activeTab} items={tabItems} keepMounted />
    </WorkspaceLayout>;
}
