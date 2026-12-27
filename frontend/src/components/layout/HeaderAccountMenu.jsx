import React, { useState } from 'react';
import { Dropdown, Typography } from 'antd';
import {
    CalendarOutlined,
    ExclamationCircleOutlined,
    FolderOutlined,
    LogoutOutlined,
    PlusOutlined,
    ScheduleOutlined,
    SettingOutlined,
    ShopOutlined,
    UserOutlined,
} from '../common/icons';
import { useNavigate } from 'react-router-dom';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import useWorkspaceAction from '../../hooks/useWorkspaceAction';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import useMessage from '../../hooks/useMessage';
import { API_ENDPOINTS } from '../../constants';
import { USER_ROLE_LABELS, hasOwnerAccess } from '../../constants/roles';
import { colors, fontSize, fontWeight, radius } from '../../styles/tokens';
import Avatar from '../common/Avatar';
import IdentityBadges from '../common/IdentityBadges';
import Tooltip from '../common/Tooltip';
import { SpinIndicator } from '../common/Loading';
import useMemberPlan from '../../hooks/useMemberPlan';
import { draftPath } from '../../pages/drafts/draftWorkspace';

const { Text } = Typography;

/** 로그인한 사용자에게만 필요한 Dropdown·메뉴·아이콘 묶음. Header에서 지연 로딩한다. */
const HeaderAccountMenu = () => {
    const navigate = useWorkspaceNavigate();
    const navigateAfterLogout = useNavigate();
    const requestAction = useWorkspaceAction();
    const { user, isLoggingOut, setLoggingOut } = useAuthStore();
    const { message } = useMessage();
    const [open, setOpen] = useState(false);
    const { data: plan } = useMemberPlan(open && user?.termsAgreed !== false && !isLoggingOut);

    const handleLogout = async () => {
        if (isLoggingOut) return;
        if (!await requestAction(() => {})) return;
        setLoggingOut(true);
        const dismissProgress = message.loading({ content: '로그아웃하는 중이에요.', duration: 0, icon: <SpinIndicator /> });
        let serverLogoutFailed = false;
        try {
            // 로그아웃은 더 이상 토큰이 필요 없는 단방향 요청이다. 401 refresh를 시도하거나
            // 공용 30초 제한까지 기다리면 사용자에게 "로그아웃이 멈춘 것"처럼 보인다.
            await api.post(API_ENDPOINTS.AUTH.LOGOUT, undefined, { timeout: 8000, skipAuthRefresh: true });
        } catch {
            // 서버 응답이 없더라도 이 기기의 세션·개인 캐시는 즉시 정리한다.
            serverLogoutFailed = true;
        } finally {
            dismissProgress?.();
            useAuthStore.getState().logout();
            // 로그아웃 → 홈. 로고로 홈에 갈 때와 같은 방향(왼쪽에서)으로 돌아간다.
            navigateAfterLogout('/', { replace: true, state: { reserveRouteMotion: 'from-left' } });
            if (serverLogoutFailed) {
                message.warning('이 기기에서 로그아웃했어요. 서버 연결은 확인하지 못했어요.');
            } else {
                message.success('로그아웃했어요.');
            }
        }
    };

    const openAccountPage = to => navigate(to, { state: { reserveRouteMotion: 'account' } });
    const getMenuItems = () => {
        if (user?.termsAgreed === false) {
            return [
                {
                    key: 'terms-notice',
                    icon: <ExclamationCircleOutlined aria-hidden="true" style={{ color: colors.warning?.main || '#faad14' }} />,
                    label: '서비스 이용 동의 필요',
                    onClick: () => openAccountPage('/signup/social'),
                },
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined aria-hidden="true" />, label: isLoggingOut ? '로그아웃 중…' : '로그아웃', danger: true, disabled: isLoggingOut, onClick: handleLogout },
            ];
        }

        const items = [
            {
                key: 'profile-info',
                label: (
                    <div style={{ padding: '8px 4px' }}>
                        <span className="reserve-account-badged-name" style={{ fontSize: fontSize.base, columnGap: 5 }}>
                            <Text strong style={{ fontSize: 'inherit', lineHeight: 'inherit' }}>{user?.name || '사용자'}님</Text><IdentityBadges badges={plan?.badges} />
                        </span>
                        <div style={{ fontSize: 12, color: colors.text.tertiary, marginTop: 2 }}>{user?.email}</div>
                        <div style={{ fontSize: 11, color: colors.primary.main, marginTop: 3, fontWeight: fontWeight.semibold }}>
                            {USER_ROLE_LABELS[user?.role] || user?.role}
                        </div>
                    </div>
                ),
                disabled: false,
                onClick: () => openAccountPage('/my-page'),
            },
            { type: 'divider' },
            { key: 'my-reservations', icon: <CalendarOutlined aria-hidden="true" />, label: '내 예약 확인', onClick: () => openAccountPage('/my-reservations') },
            { key: 'profile', icon: <UserOutlined aria-hidden="true" />, label: '프로필', onClick: () => openAccountPage('/profile') },
            { key: 'drafts', icon: <FolderOutlined aria-hidden="true" />, label: '임시보관함', onClick: () => openAccountPage(draftPath('all')) },
        ];

        const isAdmin = user?.role === 'ADMIN';
        const canManageStores = hasOwnerAccess(user?.role);
        if (isAdmin || canManageStores || user?.role === 'USER') items.push({ type: 'divider' });
        if (isAdmin) {
            items.push({ key: 'admin', icon: <SettingOutlined aria-hidden="true" />, label: '관리자 패널', onClick: () => openAccountPage('/admin') });
        }

        if (canManageStores) {
            items.push(
                { key: 'business', icon: <ScheduleOutlined aria-hidden="true" />, label: '사업자 패널', onClick: () => openAccountPage('/business') },
                { type: 'divider' },
                { key: 'my-stores', icon: <ShopOutlined aria-hidden="true" />, label: '내 가게', onClick: () => openAccountPage('/my-stores') },
                { key: 'store-register', icon: <PlusOutlined aria-hidden="true" />, label: '새 가게 등록', onClick: () => openAccountPage('/store/register') },
            );
        } else if (user?.role === 'USER') {
            items.push(
                { key: 'my-stores', icon: <ShopOutlined aria-hidden="true" />, label: '내 공간 관리', onClick: () => openAccountPage('/my-stores') },
                { key: 'store-register', icon: <PlusOutlined aria-hidden="true" />, label: '무료 공간 등록', onClick: () => openAccountPage('/store/register') },
            );
        }

        items.push(
            { type: 'divider' },
            { key: 'logout', icon: <LogoutOutlined aria-hidden="true" />, label: isLoggingOut ? '로그아웃 중…' : '로그아웃', danger: true, disabled: isLoggingOut, onClick: handleLogout },
        );
        return items;
    };

    return (
        <Dropdown
            menu={{ items: getMenuItems() }}
            classNames={{ root: 'reserve-header-account-popup' }}
            transitionName="reserve-modal-fade"
            onOpenChange={setOpen}
            placement="bottomRight"
            arrow={{ pointAtCenter: true }}
            trigger={['click']}
            getPopupContainer={(trigger) => trigger.parentElement ?? document.body}
        >
            <Tooltip title="내 계정 메뉴"><button
                type="button"
                className="reserve-header-avatar-trigger"
                style={styles.trigger}
                aria-label="내 계정 메뉴 열기"
                aria-haspopup="menu"
                aria-expanded={open}
            >
                <Avatar src={user?.profileImageUrl || user?.profileImage} size={36} iconSize={fontSize['4xl']} />
            </button></Tooltip>
        </Dropdown>
    );
};

const styles = {
    trigger: {
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 0,
        padding: 0,
        background: 'transparent',
        borderRadius: radius.full,
        transition: 'opacity 0.2s',
    },
};

export default HeaderAccountMenu;
