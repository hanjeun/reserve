import { colors, radius, shadows, fontSize, fontWeight } from '../../styles/tokens';

const tabsCard = {
    backgroundColor: colors.background.paper,
    border: `1px solid ${colors.border.light}`,
    borderRadius: radius['2xl'],
    padding: '20px',
    boxShadow: shadows.card,
    marginBottom: 8,
};

const styles = {
    // 프로필과 앱 설정을 두 열로 구분한다.
    pcGrid:  { display: 'flex', gap: 32, alignItems: 'flex-start' },
    // 남는 폭은 두 열이 나누고 오른쪽 설정 열의 최대 폭은 제한한다.
    pcLeft:  { flex: '1 1 420px', minWidth: 0 },
    // sticky — 왼쪽 탭(위치/사업자 등)이 길어져도 설정이 화면에 남는다.
    // top 80은 고정 헤더(64) + 여백. alignSelf: flex-start가 없으면 flex가 높이를 늘려 sticky가 안 먹는다.
    pcRight: { flex: '1 1 300px', minWidth: 280, maxWidth: 420, position: 'sticky', top: 80, alignSelf: 'flex-start' },

    // 디자인 섹션 — 라벨(왼쪽)과 컨트롤(오른쪽)이 한 줄. 좁아지면 컨트롤이 아래로 내려간다.
    designRow: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap', padding: '4px 0',
    },
    designChoice: { display: 'grid', justifyItems: 'start', gap: 12, padding: '4px 0' },
    // 글꼴과 포인트 색은 좁은 화면에서도 두 열을 유지한다.
    designGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 12,
        padding: '4px 0',
    },

    profileHeader: {
        display: 'flex', alignItems: 'center', gap: 16,
        padding: '20px 24px',
        backgroundColor: colors.background.paper,
        borderRadius: radius['2xl'],
        border: `1px solid ${colors.border.light}`,
        boxShadow: shadows.card,
        marginBottom: 24,
    },
    userName: {
        display: 'block', fontSize: fontSize.lg,
        fontWeight: fontWeight.bold, color: colors.text.primary, lineHeight: 1.4,
    },
    userEmail: { display: 'block', fontSize: fontSize.sm, color: colors.text.tertiary },
    userRole: {
        display: 'block', fontSize: fontSize.xs,
        color: colors.primary.main, fontWeight: fontWeight.semibold, marginTop: 2,
    },
    tabsCard,
    editCard: { ...tabsCard, padding: '20px clamp(12px, 50% - 160px, 20px)' },
    sectionTitle: {
        display: 'block', fontSize: fontSize.base,
        fontWeight: fontWeight.bold, color: colors.text.primary, marginBottom: 16,
    },
    loginMethodLabel: { minWidth: 0, padding: '8px 0', overflowWrap: 'anywhere' },
    loginMethodActions: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, padding: '8px 0' },
    loginMethodHint: { display: 'block', fontSize: fontSize.xs, color: colors.text.tertiary, marginTop: 4 },
    securityNotice: {
        display: 'flex', alignItems: 'center', gap: 6,
        backgroundColor: colors.primary.light,
        borderRadius: radius.lg, padding: '8px 12px', marginBottom: 16,
    },
    deleteSection: {
        display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', gap: 16,
        padding: '20px 24px',
        backgroundColor: colors.background.paper,
        borderRadius: radius['2xl'],
        border: `1px solid ${colors.error.light}`,
        boxShadow: shadows.card,
    },
    notificationSection: {
        backgroundColor: colors.background.paper,
        border: `1px solid ${colors.border.light}`,
        borderRadius: radius['2xl'],
        // 아이콘 세 개와 라벨에 필요한 폭부터 확보하고 남은 공간을 카드 여백으로 써요.
        padding: '20px clamp(8px, 50% - 132px, 24px)',
        boxShadow: shadows.card,
    },
    notifRow: {
        display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', gap: 16,
        padding: '8px 0',
    },
};

export default styles;
