import { useState } from 'react';
import { LockOutlined, UserOutlined } from '../common/icons';
import { useDocumentEntry, useSkeletonShown } from './loadingPresentation';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import FeedSkeleton from '../feed/FeedSkeleton';
import { activityTab } from '../../constants/myActivity';
import MyActivityLayout from '../../pages/member/MyActivityLayout';
import { PageStatusSkeleton } from '../common/PageStatus';
import BenefitListSkeleton from '../common/BenefitListSkeleton';
import FeedRouteSkeleton from '../feed/FeedRouteSkeleton';
import WaitingRouteSkeleton from '../waiting/WaitingRouteSkeleton';
import StoreNewsSkeleton, { StoreNewsPublicToolbarSkeleton } from '../store-news/StoreNewsSkeleton';
import { useLocation } from 'react-router-dom';
import useAuthStore from '../../store/useAuthStore';
import BenefitDetailSkeleton from '../common/BenefitDetailSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';
import DiscoveryRouteSkeleton from './DiscoveryRouteSkeleton';
import { STORE_LIST_PAGE_SIZE } from '../../constants/storeListPageSize';
import MyPageSkeleton from './MyPageSkeleton';
import { SERVICE_DOMAIN_OPTIONS, SERVICE_DOMAIN_FILTER_OPTIONS, OWNER_STORE_SORT_OPTIONS, SORT_OPTIONS,
    RESERVATION_STATUS_FILTER_OPTIONS, RESERVATION_SORT_OPTIONS } from '../../constants';
import PropTypes from 'prop-types';
import { SkeletonPageTitle as PageTitle, SkeletonPageDescription as PageDescription } from '../common/PageTypography';
import TextBone from '../common/SkeletonText';
import Bone from '../common/Bone';
import CheckboxSkeleton from '../common/CheckboxSkeleton';
import PageContainer from '../common/PageContainer';
import { ReservationCardSkeleton, ReservationSummaryCardSkeleton, MyReservationCardSkeleton } from '../common/Skeletons';
import StoreDetailLoading from '../store/StoreDetailLoading';
import StoreOnboardingSkeleton from '../store/StoreOnboardingSkeleton';
import { ListingHeader, ListingToolbarSkeleton, RefreshToolbarSkeleton, SegmentedControlSkeleton } from './routeSkeletonParts';
import { reservationSkeletonFilters } from './reservationSkeletonFilters';
import { WaitingTabSkeleton, MyWaitingSkeleton } from '../waiting/WaitingSkeleton';
import { MY_WAITING_STATUSES, MY_WAITING_SORTS } from '../waiting/waitingDirectoryFilters';
import AdminTabRouteSkeleton, { AdsRouteSkeleton, StatisticsRouteSkeleton, ChatIntroRouteSkeleton } from './WorkspaceRouteSkeletons';
import WorkspaceLayout from './WorkspaceLayout';
import OwnedStoresSkeleton from '../store/OwnedStoresSkeleton';
import { spaceSort } from '../store/spaceColumns';
import SpaceReservationsSkeleton from '../store/SpaceReservationsSkeleton';
import { ADMIN_WORKSPACE_GROUPS, BUSINESS_WORKSPACE_GROUPS, PERSONAL_SPACE_GROUPS, personalSpaceTab, resolveAdminTab, resolveBusinessTab } from '../../constants/workspaces';
import ReservationNoticeSkeleton from '../../pages/legal/ReservationNoticeSkeleton';
import WithdrawalRecoverySkeleton from '../../pages/auth/WithdrawalRecoverySkeleton';
import { normalizeRouteSkeletonPath } from './routeSkeletonKind';
import { discoveryComingSoonScreen } from '../../constants/discoveryComingSoon';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { resolveViewMode } from '../../utils/viewMode';
import { readQuerySelection } from '../../utils/querySelection';
import { agreement, breakpoints, colors, field } from '../../styles/tokens';
import { StateIllustrationSkeleton } from '../common/StateIllustration';
import { GUIDE_PAGES, guidePageForPath, guideStyles } from '../../pages/legal/GuidePageMetadata';
import { hasAdminAccess, hasOwnerAccess } from '../../constants/roles';
import { DraftListSkeleton } from '../../pages/drafts/DraftList';
import { DRAFTS_TITLE, draftPath, draftWorkspace } from '../../pages/drafts/draftWorkspace';

// 라우트별 골격은 실제 페이지의 틀·여백·순서를 공유한다.
// 고정 문구도 실제 줄바꿈·크기를 유지하는 SkeletonText로 가린다.

export { TextBone };

const optionValueOr = (options, value, fallback) => options.some(option => option.value === value) ? value : fallback;
const storeSkeletonFilters = (params, sortOptions, fallbackSort) => [
    { value: readQuerySelection('domain', params.get('domain')) || '', options: SERVICE_DOMAIN_FILTER_OPTIONS, className: 'reserve-explore-domain-filter' },
    { value: optionValueOr(sortOptions, params.get('sort'), fallbackSort), options: sortOptions, className: 'reserve-explore-sort-filter' },
];

/* 인증 화면 골격 */

const authTitle = { marginBottom: 12 };
const authSubtitle = { display: 'block' };
const centerRow = (height, extra) => ({ display: 'flex', alignItems: 'center', justifyContent: 'center', height, ...extra });
const buttonBone = <Bone height={56} borderRadius={16} />;

// Form.Item(large) 한 칸 — 입력 54 + 아래 여백 24. 여백은 블록 여백이라 다음 형제의 위 여백과 겹친다(실제 폼과 같다).
const AuthInput = () => <div style={{ marginBottom: 24 }}><Bone height={field.height} borderRadius={field.radius} /></div>;

// 약관 동의 묶음(styles/tokens/agreement): 전체 동의 줄 → 구분선 → 항목 줄들. 순서는 화면마다 다르다.
function AgreementRows({ dividerFirst, itemGap, allHeight = 22 }) {
    const divider = <div style={agreement.divider} />;
    const items = ['서비스 이용약관', '개인정보 처리방침', dividerFirst ? '이메일 마케팅 수신' : '이메일 마케팅 수신 동의'];
    return <>
        {dividerFirst && divider}
        <div style={{ ...agreement.allRow, cursor: 'default', minHeight: allHeight }}>
            <CheckboxSkeleton /><TextBone style={{ ...agreement.allText, cursor: 'default' }}>
                {dividerFirst ? '전체 동의하기' : 'RESERVE 서비스 이용에 모두 동의해요'}
            </TextBone>
        </div>
        {!dividerFirst && divider}
        <div style={{ display: 'flex', flexDirection: 'column', gap: itemGap }}>
            {items.map((label, index) => (
                <div key={label} style={{ ...agreement.itemRow, minHeight: 26, boxSizing: 'border-box' }}>
                    <div style={{ ...agreement.itemLeft, cursor: 'default' }}>
                        <CheckboxSkeleton />
                        <span style={{ ...agreement.itemText, cursor: 'default' }}>
                            <TextBone className="reserve-field-requirement">{index < 2 ? '필수' : '선택'}</TextBone>
                            <TextBone>{label}</TextBone>
                        </span>
                    </div>
                    {index < 2 && <span style={{ ...agreement.viewLink, cursor: 'default' }}><TextBone>보기</TextBone></span>}
                </div>
            ))}
        </div>
    </>;
}
AgreementRows.propTypes = { dividerFirst: PropTypes.bool, itemGap: PropTypes.number.isRequired, allHeight: PropTypes.number };

function LoginSkeleton() {
    return <PageContainer size="sm" paddingTop="80px" center>
        <div>
            <PageTitle aria-label="로그인" className="reserve-auth-title" style={authTitle}><LockOutlined aria-hidden="true" /></PageTitle>
            <PageDescription style={{ ...authSubtitle, marginBottom: 48 }}>예약이 필요한 순간, RESERVE</PageDescription>
            <AuthInput /><AuthInput />
            <div className="reserve-login-tools" style={{ ...centerRow(44), justifyContent: 'space-between' }}>
                <CheckboxSkeleton label="로그인 유지" />
                <div style={{ display: 'flex', gap: 12 }}><Bone width={32} height={32} borderRadius={10} /><Bone width={32} height={32} borderRadius={10} /></div>
            </div>
            <div className="reserve-login-actions">{buttonBone}{buttonBone}</div>
            {/* '또는 소셜 로그인' 구분선 */}
            <div style={{ ...centerRow(22), gap: 16, margin: '32px 0' }}>
                <span style={{ flex: 1, borderTop: `1px solid ${colors.border.light}` }} /><Bone width={92} height={12} /><span style={{ flex: 1, borderTop: `1px solid ${colors.border.light}` }} />
            </div>
            <div style={centerRow(52, { gap: 20 })}>
                {['kakao', 'naver', 'google'].map(key => <Bone key={key} width={52} height={52} borderRadius="50%" />)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, marginTop: 32 }}>
                <div style={centerRow(24)}><Bone width={196} height={14} /></div>
            </div>
        </div>
    </PageContainer>;
}

function SignupSkeleton() {
    return <PageContainer size="sm" paddingTop="60px" center>
        <div style={{ textAlign: 'left' }}>
            <PageTitle aria-label="회원가입" className="reserve-auth-title" style={{ ...authTitle, textAlign: 'center' }}><UserOutlined aria-hidden="true" /></PageTitle>
            <PageDescription style={{ ...authSubtitle, marginBottom: 40, textAlign: 'center' }}>간편한 가입으로 예약을 시작하세요</PageDescription>
            {['name', 'email', 'password', 'confirm'].map(key => <AuthInput key={key} />)}
            <div style={{ marginTop: 32 }}><AgreementRows dividerFirst itemGap={8} /></div>
            <div style={{ marginTop: 20 }}>{buttonBone}</div>
            <div style={centerRow(24, { marginTop: 32 })}><Bone width={220} height={14} /></div>
        </div>
    </PageContainer>;
}

const STEP_LABEL_WIDTHS = [['email', 59], ['code', 48], ['password', 70]];
function ForgotPasswordSkeleton() {
    return <PageContainer size="sm" paddingTop="60px" center>
        <div>
            <PageTitle style={authTitle}>비밀번호 찾기</PageTitle>
            <PageDescription style={{ ...authSubtitle, marginBottom: 40 }}>가입한 이메일로 인증 후 비밀번호를 재설정해요</PageDescription>
            {/* 단계 표시(StepIndicator): 원 28 + 6 + 글자 17, 단계 사이 선은 글자 줄 위(아래 20)에 걸린다. */}
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 40 }}>
                {STEP_LABEL_WIDTHS.map(([key, width], index) => (
                    <div key={key} style={{ display: 'contents' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                            <Bone width={28} height={28} borderRadius="50%" />
                            <div style={centerRow(17)}><Bone width={width} height={11} /></div>
                        </div>
                        {index < STEP_LABEL_WIDTHS.length - 1 && <div style={{ flex: 1, height: 2, margin: '0 8px 20px', background: colors.gray[100] }} />}
                    </div>
                ))}
            </div>
            <AuthInput />
            <div style={centerRow(22, { marginTop: 20 })}><Bone width={121} height={13} /></div>
        </div>
    </PageContainer>;
}

function SocialAgreementSkeleton() {
    return <PageContainer size="sm" paddingTop="80px">
        <div style={{ maxWidth: 400, margin: '0 auto' }}>
            <PageTitle style={{ marginBottom: 8 }}>RESERVE 서비스 이용 동의</PageTitle>
            <PageDescription style={{ ...authSubtitle, marginBottom: 40 }}>서비스 시작을 위해 아래 약관에 동의해주세요.</PageDescription>
            <div style={{ marginTop: 32 }}><AgreementRows itemGap={12} allHeight={24} /></div>
            <div style={{ marginTop: 40 }}>{buttonBone}</div>
            <div style={{ marginTop: 12 }}>{buttonBone}</div>
        </div>
    </PageContainer>;
}

function AccountRecoverySkeleton({ search }) {
    const withdrawn = new URLSearchParams(search).get('type') === 'withdrawn';
    return <PageContainer size="sm" paddingTop="60px" center>
        <PageTitle style={authTitle}>{withdrawn ? '탈퇴한 계정' : '잠긴 계정 복구'}</PageTitle>
        <PageDescription style={{ marginBottom: 32 }}>
            {withdrawn ? '탈퇴가 완료되면 로그인 정보와 이메일을 지워요. 다시 이용하려면 새로 가입해주세요. 새 계정으로 시작해요.'
                : '잠긴 계정에 등록된 보안 이메일을 입력해주세요.'}
        </PageDescription>
        {!withdrawn && <AuthInput />}
        <div style={centerRow(24)}><Bone width={withdrawn ? 200 : 72} height={14} /></div>
        <div style={centerRow(24, { marginTop: 20 })}><Bone width={120} height={14} /></div>
    </PageContainer>;
}
AccountRecoverySkeleton.propTypes = { search: PropTypes.string };

function WithdrawalRouteSkeleton() {
    return <PageContainer size="sm" paddingTop="60px">
        <PageTitle>탈퇴 자료 복구</PageTitle>
        <WithdrawalRecoverySkeleton />
    </PageContainer>;
}

function QrRouteSkeleton({ pathname }) {
    const login = pathname === '/qr/approve';
    return <PageContainer size="sm">
        <PageTitle>{login ? '다른 기기 로그인 승인' : '방문 체크인'}</PageTitle>
        <PageDescription>{login ? '직접 연 로그인 화면의 QR을 스캔했다면 화면에 보이는 숫자를 입력해주세요.'
            : '현장에서 안내받은 QR의 방문을 확인해주세요.'}</PageDescription>
        {login && <>
            <TextBone>화면에 표시된 숫자 6자리</TextBone>
            <Bone height={field.height} borderRadius={field.radius} />
        </>}
        {buttonBone}
        <TextBone>{login ? 'RESERVE 홈' : 'QR 스캐너 열기'}</TextBone>
    </PageContainer>;
}
QrRouteSkeleton.propTypes = { pathname: PropTypes.string.isRequired };

const AUTH_SKELETONS = {
    '/account-recovery': AccountRecoverySkeleton,
    '/withdrawal-recovery': WithdrawalRouteSkeleton,
    '/qr/approve': QrRouteSkeleton,
    '/qr/check-in': QrRouteSkeleton,
    '/login': LoginSkeleton,
    '/signup': SignupSkeleton,
    '/forgot-password': ForgotPasswordSkeleton,
    '/signup/social': SocialAgreementSkeleton,
};
export function AuthRouteSkeleton({ pathname = '/login', search = '' }) {
    const path = normalizeRouteSkeletonPath(pathname);
    const Skeleton = AUTH_SKELETONS[path] ?? LoginSkeleton;
    return <Skeleton pathname={path} search={search} />;
}
AuthRouteSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };

/* 문서 화면 골격 */

const LEGAL_TITLES = {
    '/terms': '서비스 이용약관',
    '/privacy': '개인정보 처리방침',
    '/content-sources': '콘텐츠 출처·권리 안내',
};
// 문단 줄(15px × 1.8 = 27px) — 실제 Section: 제목(h4 28 + 아래 12) → 본문, 섹션 아래 32.
const LEGAL_SECTIONS = [['a', [100, 92, 64]], ['b', [96, 88, 90, 52]], ['c', [98, 70]]];
export function LegalRouteSkeleton({ pathname = '' }) {
    if (pathname.startsWith('/reservation-notice/')) return <PageContainer size="md" paddingTop="60px">
        <div style={{ marginBottom: 40 }}><PageTitle>예약 안내</PageTitle></div>
        <ReservationNoticeSkeleton />
    </PageContainer>;
    const title = LEGAL_TITLES[normalizeRouteSkeletonPath(pathname)];
    return <PageContainer size="md" paddingTop="60px">
        <div style={{ marginBottom: 40 }}>
            {title
                ? <PageTitle style={{ marginBottom: 8 }}>{title}</PageTitle>
                : <Bone width="48%" height={30} style={{ margin: '25px 0 12px' }} />}
            {/* 시행일·수정일 한 줄(13px 글자, 22px 줄) */}
            <div style={{ height: 22, display: 'flex', alignItems: 'center' }}><Bone width={170} height={13} /></div>
        </div>
        {LEGAL_SECTIONS.map(([key, lines]) => (
            <div key={key} style={{ marginBottom: 32 }}>
                <div style={{ height: 28, display: 'flex', alignItems: 'center', marginBottom: 12 }}><Bone width="36%" height={18} /></div>
                {lines.map((width, index) => (
                    <div key={`${key}-${width}-${index}`} style={{ height: 27, display: 'flex', alignItems: 'center' }}><Bone width={`${width}%`} height={13} /></div>
                ))}
            </div>
        ))}
    </PageContainer>;
}
LegalRouteSkeleton.propTypes = { pathname: PropTypes.string };

// 제목·설명·안내 구분·섹션 순서는 실제 공개 이용안내와 같은 작은 메타데이터에서 읽는다.
export function GuideRouteSkeleton({ pathname = '' }) {
    const guide = guidePageForPath(normalizeRouteSkeletonPath(pathname));
    if (!guide) return null;
    return <PageContainer size="md" paddingTop="60px">
        <header style={guideStyles.header}>
            <PageTitle level={1} style={guideStyles.title}>{guide.title}</PageTitle>
            <PageDescription style={guideStyles.description}>{guide.description}</PageDescription>
        </header>
        <div style={guideStyles.navigation}>
            {Object.entries(GUIDE_PAGES).map(([path, page]) => <span key={path} style={guideStyles.navigationItem}>
                <TextBone>{page.title}</TextBone>
            </span>)}
        </div>
        {guide.sections.map(section => <section key={section.id} style={guideStyles.section}>
            <h2 style={guideStyles.sectionTitle}><TextBone>{section.title}</TextBone></h2>
            {[100, 92, 64].map(width => <div key={width} style={{ height: 27, display: 'flex', alignItems: 'center' }}>
                <Bone width={width + '%'} height={13} />
            </div>)}
            <div style={{ minHeight: 44, display: 'flex', alignItems: 'center' }}><Bone width={130} height={14} /></div>
        </section>)}
    </PageContainer>;
}
GuideRouteSkeleton.propTypes = { pathname: PropTypes.string };

/* 피드 화면 골격 */

// 실제 화면과 같은 틀(.reserve-discovery-coming-soon — 최소 높이·세로 가운데 정렬)과 같은 문구 줄바꿈을 쓴다.
export function ComingSoonRouteSkeleton({ pathname = '' }) {
    const screen = discoveryComingSoonScreen(pathname);
    return <section className="reserve-discovery-coming-soon">
        <StateIllustrationSkeleton style={{ marginBottom: 8 }} />
        <Bone width={60} height={27} borderRadius={100} />
        {screen && <>
            <PageTitle level={1}>{screen.heading}</PageTitle>
            <PageDescription>{screen.description}</PageDescription>
        </>}
        <div style={{ minHeight: 44, marginTop: 8, display: 'flex', alignItems: 'center' }}><Bone width={110} height={16} /></div>
    </section>;
}
ComingSoonRouteSkeleton.propTypes = { pathname: PropTypes.string };

/* 결제 결과 — 처음 도착하면 '결제 처리 중(확인 중)' 화면이 뜬다. 그 배치를 따른다. ── */

export function PaymentResultRouteSkeleton() {
    return <PageContainer size="sm" paddingTop="56px" className="reserve-payment-result-page">
        <div className="reserve-payment-result">
            <div className="reserve-payment-result__content">
                <StateIllustrationSkeleton />
                <div className="reserve-payment-result__title reserve-page-title ant-typography" style={{ height: '1.4em', display: 'flex', alignItems: 'center' }}><Bone width={132} height="0.9em" /></div>
                {/* 설명 두 줄 — PageDescription과 같은 16px × 1.65. */}
                <div className="reserve-payment-result__description reserve-page-description ant-typography" style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ height: '1.65em', display: 'flex', alignItems: 'center', width: '100%', justifyContent: 'center' }}><Bone width="92%" height={14} /></div>
                    <div style={{ height: '1.65em', display: 'flex', alignItems: 'center', width: '100%', justifyContent: 'center' }}><Bone width="60%" height={14} /></div>
                </div>
                <div className="reserve-payment-result__recovery" style={{ height: 24, display: 'flex', alignItems: 'center' }}><Bone width={220} height={12} /></div>
            </div>
        </div>
    </PageContainer>;
}

/* 관리자·사업자 작업 공간 골격 */

export function AdminRouteSkeleton({ search = '' }) {
    const params = new URLSearchParams(search);
    const tab = resolveAdminTab(params.get('tab'));
    return <WorkspaceLayout loading title="관리자 패널"
        groups={ADMIN_WORKSPACE_GROUPS} activeKey={tab} hrefFor={key => '?tab=' + key}>
        {tab === 'news' ? <StoreNewsSkeleton view={params.get('view') === 'cards' ? 'cards' : 'list'} /> : <AdminTabRouteSkeleton tab={tab} search={search} />}
    </WorkspaceLayout>;
}
AdminRouteSkeleton.propTypes = { search: PropTypes.string };

export function BusinessRouteSkeleton({ search = '' }) {
    const params = new URLSearchParams(search);
    const tab = resolveBusinessTab(params.get('tab'));
    const returnTab = resolveBusinessTab(params.get('qrReturn'));
    const contentTab = tab === 'qr-checkin' ? (returnTab === 'qr-checkin' ? 'reservations' : returnTab) : tab;
    const isCards = resolveViewMode('/business', params, 'list') === 'cards';
    return <WorkspaceLayout loading title="사업자 파트너 패널"
        groups={BUSINESS_WORKSPACE_GROUPS} activeKey={tab} hrefFor={key => '?tab=' + key}>
        {contentTab === 'waiting' && <WaitingTabSkeleton view={isCards ? 'cards' : 'list'} />}
        {contentTab === 'news' && <StoreNewsSkeleton view={params.get('view') === 'cards' ? 'cards' : 'list'} />}
        {contentTab === 'ads' && <AdsRouteSkeleton />}
        {contentTab === 'analytics' && <StatisticsRouteSkeleton search={search} />}
        {contentTab === 'chat-intro' && <ChatIntroRouteSkeleton business />}
        {contentTab === 'reservations' && <>
            <ListingToolbarSkeleton filters={reservationSkeletonFilters({
                store: readQuerySelection('reservationStore', params.get('reservationStore')) || 'ALL',
                status: optionValueOr(RESERVATION_STATUS_FILTER_OPTIONS, params.get('reservationStatus'), 'ALL'),
                sort: optionValueOr(RESERVATION_SORT_OPTIONS, params.get('reservationSort'), 'recent'),
            })} />
            <RefreshToolbarSkeleton search />
            {isCards ? <ReservationSummaryCardSkeleton count={5} /> : <ReservationCardSkeleton count={5} />}
        </>}
    </WorkspaceLayout>;
}
BusinessRouteSkeleton.propTypes = { search: PropTypes.string };

/* 모바일 메시지 골격과 PC 패널 복귀 */

export function MessagesRouteSkeleton({ search = '' }) {
    const isWide = useWindowWidth() >= breakpoints.tablet;
    const skeletonShown = useSkeletonShown();
    const documentEntry = useDocumentEntry();
    const [entering] = useState(() => !skeletonShown && !documentEntry);
    const pageClass = `reserve-messages-page reserve-messages-route${entering ? ' is-opening' : ''}`;
    // PC 에서는 실제 페이지가 아무것도 그리지 않고 곧바로 돌아간다 — 빈 자리만 둔다.
    if (isWide) return <div style={{ minHeight: 'calc(100svh - 64px)' }} />;
    const storeId = Number(new URLSearchParams(search).get('storeId'));
    if (Number.isInteger(storeId) && storeId > 0) {
        // 가게 문의로 바로 들어오면 대화 화면이 열린다(MessengerContent 의 모바일 대화 배치).
        return <div className={pageClass}>
            <div className="reserve-messenger reserve-messenger--page has-thread has-mobile-thread">
                <section className="reserve-messenger-thread">
                    <div className="reserve-messenger-thread-heading">
                        <Bone width={40} height={40} borderRadius={15} />
                        <span className="reserve-messenger-thread-copy" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}><Bone width={120} height={15} /><Bone width={64} height={11} /></span>
                    </div>
                    <div className="reserve-messenger-thread-body">
                        <div className="reserve-messenger-thread-skeleton">
                            <div><Bone width="65%" height={44} borderRadius={14} /><Bone width="50%" height={44} borderRadius={14} style={{ marginLeft: 'auto' }} /><Bone width="75%" height={44} borderRadius={14} /></div>
                        </div>
                    </div>
                </section>
            </div>
        </div>;
    }
    // 기본은 메신저 홈: 표지 200 → 고객지원 안내 카드 → 아래 탭 3개.
    return <div className={pageClass}>
        <div className="reserve-messenger reserve-messenger--page is-home">
            <section className="reserve-messenger-home">
                <div className="reserve-messenger-brand-cover"><Bone height="100%" borderRadius={0} /></div>
                <div className="reserve-messenger-home-scroll">
                    <div className="reserve-messenger-welcome">
                        <div className="reserve-messenger-welcome-sender"><Bone width={40} height={40} borderRadius={15} /><Bone width={132} height={15} /></div>
                        <div style={{ margin: '14px 0 18px', height: 23, display: 'flex', alignItems: 'center' }}><Bone width="85%" height={14} /></div>
                        <Bone height={46} borderRadius={12} />
                    </div>
                </div>
            </section>
            <div className="reserve-messenger-footer">
                {['home', 'conversations', 'settings'].map(key => (
                    <div key={key} className="reserve-messenger-footer-tab"><Bone width={21} height={21} borderRadius={6} /><span style={{ height: 17, display: 'flex', alignItems: 'center' }}><Bone width={22} height={11} /></span></div>
                ))}
            </div>
        </div>
    </div>;
}
MessagesRouteSkeleton.propTypes = { search: PropTypes.string };

/* 가게 등록·수정 — 첫 질문·항목 선택과 같은 PageContainer 를 그린다. ── */
export function StoreFormRouteSkeleton({ pathname = '' }) {
    const personal = useAuthStore(state => state.user?.role === 'USER');
    const { state } = useLocation();
    return <StoreOnboardingSkeleton personalRegistration={personal}
        scheduleType={!state?.storeDraftResume && state?.spaceSchedule}
        mode={normalizeRouteSkeletonPath(pathname).endsWith('/edit') ? 'edit' : 'create'} />;
}
StoreFormRouteSkeleton.propTypes = { pathname: PropTypes.string };

// StoreDetail.jsx 의 BREAKPOINT 와 같은 값 — PC 두 칸 배치가 시작되는 폭.

// 모듈·데이터 로딩에서 같은 컴포넌트·개수·보기 배치를 사용한다.
function DraftsRouteSkeleton({ search = '' }) {
    const role = useAuthStore(state => state.user?.role);
    const { groups, activeKey } = draftWorkspace(new URLSearchParams(search).get('tab'), hasOwnerAccess(role), hasAdminAccess(role), role === 'USER');
    return <WorkspaceLayout loading title={DRAFTS_TITLE} groups={groups} activeKey={activeKey} hrefFor={draftPath}>
        <DraftListSkeleton />
    </WorkspaceLayout>;
}
DraftsRouteSkeleton.propTypes = { search: PropTypes.string };

function ActivitySkeleton({ pathname, search = '' }) {
    const params = new URLSearchParams(search);
    const tab = pathname === '/my-favorites' ? 'favorites' : activityTab(params.get('tab'));
    const isList = resolveViewMode(pathname, params, 'cards') === 'list';
    return <MyActivityLayout tab={tab} loading>
        {tab === 'favorites' ? <>
            <RefreshToolbarSkeleton viewControl />
            <div className={isList ? 'reserve-store-list-rows' : 'rsv-fav-grid'}>
                {isList ? <StoreListRowSkeleton count={8} /> : <StoreCardSkeleton count={8} />}
            </div>
        </> : <FeedSkeleton />}
    </MyActivityLayout>;
}
ActivitySkeleton.propTypes = { pathname: PropTypes.string.isRequired, search: PropTypes.string };

function CardsSkeleton({ pathname = '', search = '' }) {
    const personal = useAuthStore(state => state.user?.role === 'USER');
    const params = new URLSearchParams(search);
    const view = resolveViewMode(pathname, params, 'cards');
    const listing = <>
        <ListingToolbarSkeleton className="" filters={storeSkeletonFilters(params, OWNER_STORE_SORT_OPTIONS, 'recent')} />
        <OwnedStoresSkeleton view={view} personal={personal} />
    </>;
    if (!personal) return <PageContainer size="xl" paddingTop="40px" className="reserve-mystore-page">
        <ListingHeader title="내 가게 관리" />
        {listing}
    </PageContainer>;
    const activeKey = personalSpaceTab(params);
    return <WorkspaceLayout loading title="내 공간" groups={PERSONAL_SPACE_GROUPS} activeKey={activeKey}
        hrefFor={key => '/my-stores?tab=' + key}>
        {activeKey === 'reservations' ? <SpaceReservationsSkeleton sort={spaceSort(params)} /> : <div className="reserve-mystore-page">{listing}</div>}
    </WorkspaceLayout>;
}
CardsSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };

function StoreListRouteSkeleton({ pathname = '/stores', search = '' }) {
    const params = new URLSearchParams(search);
    const isList = resolveViewMode(pathname, params, 'cards') === 'list';
    return (
        <PageContainer size="xl" paddingTop="16px" className="reserve-explore-page">
            <ListingToolbarSkeleton className="" region count={null} filters={storeSkeletonFilters(params, SORT_OPTIONS, 'recommended')} />
            <RefreshToolbarSkeleton search />
            <div className={isList ? 'reserve-store-list-rows' : 'rsv-store-grid'}>
                {isList
                    ? <StoreListRowSkeleton count={STORE_LIST_PAGE_SIZE} />
                    : <StoreCardSkeleton count={STORE_LIST_PAGE_SIZE} />}
            </div>
        </PageContainer>
    );
}
StoreListRouteSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };

function ReservationsSkeleton({ pathname = '/my-reservations', search = '' }) {
    const params = new URLSearchParams(search);
    const isCards = resolveViewMode(pathname, params, 'list') === 'cards';
    const waiting = params.get('tab') === 'waiting';
    return <PageContainer size="xl" paddingTop="40px" className="reserve-myreservation-page">
        <ListingHeader title="내 예약 확인" />
        <div style={{ marginBottom: 20 }}><SegmentedControlSkeleton
            value={waiting ? 'waiting' : 'reservation'}
            options={[{ value: 'reservation', label: '예약' }, { value: 'waiting', label: '웨이팅' }]} /></div>
        {waiting ? <MyWaitingSkeleton view={isCards ? 'cards' : 'list'}
            statusLabel={MY_WAITING_STATUSES.find(option => option.value === optionValueOr(MY_WAITING_STATUSES, params.get('waitingStatus'), 'ALL')).label}
            sortLabel={MY_WAITING_SORTS.find(option => option.value === optionValueOr(MY_WAITING_SORTS, params.get('waitingSort'), 'recent')).label} /> : <>
            <ListingToolbarSkeleton filters={reservationSkeletonFilters({
                status: optionValueOr(RESERVATION_STATUS_FILTER_OPTIONS, params.get('status'), 'ALL'),
                sort: optionValueOr(RESERVATION_SORT_OPTIONS, params.get('sort'), 'recent'),
            })} />
            <RefreshToolbarSkeleton search />
            {isCards ? <ReservationSummaryCardSkeleton count={4} /> : <MyReservationCardSkeleton count={4} />}
        </>}
    </PageContainer>;
}
ReservationsSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };

function BenefitsRouteSkeleton({ search }) {
    const business = useAuthStore(state => state.user?.role === 'BUSINESS');
    const params = new URLSearchParams(search);
    return <section className="reserve-benefits-page"><StoreNewsPublicToolbarSkeleton business={business} type={readQuerySelection('newsType', params.get('newsType')) || 'ALL'} period={readQuerySelection('period', params.get('period')) === 'ALL' ? 'ALL' : 'ONGOING'} /><section className="reserve-benefits-news">
        <div className="reserve-benefits-news-content"><BenefitListSkeleton /></div>
    </section></section>;
}
BenefitsRouteSkeleton.propTypes = { search: PropTypes.string };

// 가게 소식 상세 — 페이지가 데이터 로딩 때 그리는 뼈대를 그대로 쓴다.
const BenefitDetailRouteSkeleton = () => <BenefitDetailSkeleton />;

function SearchSkeleton() {
    const skeletonShown = useSkeletonShown();
    const documentEntry = useDocumentEntry();
    // 첫 골격의 모션은 표시 기록이 갱신돼도 유지하고, 부트 셸 교체 때 다시 시작하지 않는다.
    const [entering] = useState(() => !skeletonShown && !documentEntry);
    return <div className={'reserve-search-page' + (entering ? ' reserve-search-page--entering' : '')}>
        <div className="reserve-search-header">
            <div className="reserve-search-field"><Bone width="65%" height={16} style={{ marginLeft: 16 }} /></div>
            <Bone width={44} height={16} />
        </div>
        <div className="reserve-search-content">
            <Bone width={180} height={26} style={{ marginBottom: 20 }} />
            <div className="reserve-search-domain-grid">
                {SERVICE_DOMAIN_OPTIONS.map(domain => <div key={domain.value} className="reserve-search-domain reserve-route-search-domain">
                    <Bone width={64} height={60} borderRadius={12} /><Bone width={68} height={14} />
                </div>)}
            </div>
            <div className="reserve-search-quick">
                <Bone width={88} height={26} style={{ marginBottom: 20 }} />
                <div className="reserve-search-keywords">
                    {SERVICE_DOMAIN_OPTIONS.map(domain => <Bone key={domain.value} width={68} height={44} borderRadius={100} />)}
                </div>
            </div>
            <section className="reserve-search-recent">
                <div className="reserve-search-recent-heading"><h2><TextBone>최근 검색</TextBone></h2></div>
                <div className="reserve-search-recent-empty"><Bone width={150} height={16} /></div>
            </section>
        </div>
    </div>;
}

const KINDS = {
    search: SearchSkeleton,
    'my-page': MyPageSkeleton,
    discovery: DiscoveryRouteSkeleton,
    'store-form': StoreFormRouteSkeleton,
    // 가게 상세 페이지가 데이터 로딩 때 쓰는 것과 같은 틀·스켈레톤
    detail: StoreDetailLoading,
    cards: CardsSkeleton,
    activity: ActivitySkeleton,
    drafts: DraftsRouteSkeleton,
    'store-list': StoreListRouteSkeleton,
    waiting: WaitingRouteSkeleton,
    reservations: ReservationsSkeleton,
    benefits: BenefitsRouteSkeleton,
    'benefit-detail': BenefitDetailRouteSkeleton,
    feed: FeedRouteSkeleton,
    'feed-detail': FeedRouteSkeleton,
    'feed-author': FeedRouteSkeleton,
    'feed-notifications': FeedRouteSkeleton,
    'coming-soon': ComingSoonRouteSkeleton,
    auth: AuthRouteSkeleton,
    legal: LegalRouteSkeleton,
    guide: GuideRouteSkeleton,
    'payment-result': PaymentResultRouteSkeleton,
    admin: AdminRouteSkeleton,
    business: BusinessRouteSkeleton,
    messages: MessagesRouteSkeleton,
    // 소셜 로그인 콜백 — 문서형 틀
    document: LegalRouteSkeleton,
    // 알 수 없는 주소 — NotFound 와 같은 틀(PageStatus). 작고 오류 폴백과 공유하므로 첫 번들에 둔다.
    'not-found': PageStatusSkeleton,
};

export default function RoutePageSkeleton({ kind, pathname, search }) {
    const Skeleton = KINDS[kind];
    return <Skeleton pathname={pathname} search={search} />;
}
RoutePageSkeleton.propTypes = { kind: PropTypes.string.isRequired, pathname: PropTypes.string.isRequired, search: PropTypes.string };
