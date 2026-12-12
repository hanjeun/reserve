import { useState } from 'react';
import { Typography, Switch } from 'antd';
import { DesktopOutlined, SunOutlined, MoonOutlined } from '../../components/common/icons';
import { SegmentedControl, FormSelect } from '../../components/common';
import useSeasonEffectPreference from '../common/seasonal-preview/useSeasonEffectPreference';
import useTheme, { FONT_OPTIONS, ACCENT_OPTIONS } from '../../hooks/useTheme';
import useStoreDraftPreferences, { showStoreDraftAutoSaveNotice } from '../../hooks/useStoreDraftPreferences';
import { useMessage } from '../../hooks';
import { memberService } from '../../services';
import { handleApiError } from '../../utils/errorHandler';
import useAuthStore from '../../store/useAuthStore';
import { colors, fontSize } from '../../styles/tokens';

import styles from './myPageStyles';

const { Text } = Typography;

const toggleResult = checked => checked ? '켰어요.' : '껐어요.';
const preferenceNoticeKey = setting => `account-preference:${setting}`;
const showSaved = (message, setting, content) => message.success({ key: preferenceNoticeKey(setting), content });

const NotificationSection = ({ user }) => {
    const { message } = useMessage();
    const sessionRevision = useAuthStore(state => state.sessionRevision);

    // 예약 알림 ──
    const notiEnabled = typeof user?.emailNotificationEnabled === 'boolean' ? user.emailNotificationEnabled : true;
    const [notiLoading, setNotiLoading] = useState(false);

    // 마케팅 수신 ──
    const marketingAgreed = user?.marketingAgreed ?? false;
    const [marketingLoading, setMarketingLoading] = useState(false);

    const isCurrentAccount = auth => user?.id != null && auth.sessionRevision === sessionRevision
        && auth.user?.id === user.id && auth.user?.role === user.role;

    const savePreference = async (field, checked, save, setLoading, notice) => {
        if (!isCurrentAccount(useAuthStore.getState())) return;
        setLoading(true);
        try {
            await save(checked);
            const auth = useAuthStore.getState();
            if (!isCurrentAccount(auth)) return;
            auth.updateUser({ ...auth.user, [field]: checked });
            showSaved(message, field, notice);
        } catch (err) {
            if (isCurrentAccount(useAuthStore.getState())) {
                handleApiError(err, { error: content => message.error({ key: preferenceNoticeKey(field), content }) },
                    '설정을 변경하지 못했어요.');
            }
        } finally {
            setLoading(false);
        }
    };

    const handleNotiToggle = checked => savePreference('emailNotificationEnabled', checked,
        value => memberService.updateMember({ emailNotificationEnabled: value }), setNotiLoading, `예약 알림 메일을 ${toggleResult(checked)}`);
    const handleMarketingToggle = checked => savePreference('marketingAgreed', checked, memberService.updateMarketingConsent,
        setMarketingLoading, checked ? '이메일 마케팅 수신에 동의했어요.' : '이메일 마케팅 수신 동의를 철회했어요.');

    return (
        <div className="reserve-settings-card" style={styles.notificationSection}>
            <Text strong style={styles.sectionTitle}>알림 설정</Text>

            {/* 예약 알림 */}
            <div style={styles.notifRow}>
                <div>
                    <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block' }}>예약 알림 메일</Text>
                    <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>예약 승인/거절 시 이메일로 알림 받기</Text>
                </div>
                <Switch className="reserve-preference-switch" size="small" aria-label="예약 알림 메일" checked={notiEnabled} loading={notiLoading} onChange={handleNotiToggle} />
            </div>

            {/* 구분선 */}
            <div style={{ borderTop: `1px solid ${colors.border.light}`, margin: '4px 0' }} />

            {/* 마케팅 수신 */}
            <div style={styles.notifRow}>
                <div>
                    <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block' }}>이메일 마케팅 수신</Text>
                    <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>프로모션·신기능 안내 메일 받기 (선택 동의)</Text>
                </div>
                <Switch className="reserve-preference-switch" size="small" aria-label="이메일 마케팅 수신" checked={marketingAgreed} loading={marketingLoading} onChange={handleMarketingToggle} />
            </div>
        </div>
    );
};

const StoreDraftSection = ({ user }) => {
    const { autoSaveEnabled, setAutoSaveEnabled } = useStoreDraftPreferences(user);
    const { message } = useMessage();
    const handleToggle = checked => {
        if (setAutoSaveEnabled(checked)) showStoreDraftAutoSaveNotice(message, checked);
    };
    return (
        <div className="reserve-settings-card" style={styles.notificationSection}>
            <Text strong style={styles.sectionTitle}>가게 작성 설정</Text>
            <div style={styles.notifRow}>
                <div>
                    <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block' }}>자동 임시저장</Text>
                </div>
                <Switch className="reserve-preference-switch" size="small" aria-label="가게 자동 임시저장" checked={autoSaveEnabled} onChange={handleToggle} />
            </div>
        </div>
    );
};

function AppearanceSelect({ label, ...props }) {
    return <div>
        <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block', marginBottom: 8 }}>{label}</Text>
        <FormSelect {...props} aria-label={label} popupMatchSelectWidth={false} />
    </div>;
}

/*
 * 모양·글꼴 설정은 기기별로 저장하며 공통 선택 도구를 사용한다.
 */
const AppearanceSection = () => {
    const { theme, setTheme, font, setFont, accent, setAccent, resolvedTheme, surface, setSurface,
        modalMotion, setModalMotion } = useTheme();
    const [seasonEffectEnabled, setSeasonEffectEnabled] = useSeasonEffectPreference();
    const { message } = useMessage();
    const handleSeasonEffectToggle = checked => {
        setSeasonEffectEnabled(checked);
        showSaved(message, 'seasonEffect', `계절 효과를 ${toggleResult(checked)}`);
    };

    return (
        <div className="reserve-appearance-section" style={styles.notificationSection}>
            <Text strong style={styles.sectionTitle}>디자인</Text>

            <div style={styles.designChoice}>
                <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary }}>모양</Text>
                <SegmentedControl
                    block={false}
                    aria-label="모양"
                    value={theme}
                    onChange={setTheme}
                    options={[
                        { value: 'system', label: <span><DesktopOutlined /> 시스템</span> },
                        { value: 'light',  label: <span><SunOutlined /> 라이트</span> },
                        { value: 'dark',   label: <span><MoonOutlined /> 다크</span> },
                    ]}
                />
            </div>

            <div style={{ borderTop: `1px solid ${colors.border.light}`, margin: '4px 0' }} />

            <div style={styles.designChoice}>
                <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary }}>표면 스타일</Text>
                <SegmentedControl block={false} value={surface} onChange={setSurface} aria-label="표면 스타일"
                    options={[{ value: 'standard', label: '기본' }, { value: 'glass', label: '리퀴드 글래스' }]} />
            </div>
            <div style={{ borderTop: `1px solid ${colors.border.light}`, margin: '4px 0' }} />

            <div style={styles.designGrid}>
                <AppearanceSelect
                    label="글꼴"
                    value={font}
                    onChange={setFont}
                    options={FONT_OPTIONS.map(o => ({
                        value: o.value,
                        label: <span style={{ fontFamily: o.stack }}>{o.label}</span>,
                    }))}
                />
                <AppearanceSelect
                    label="포인트 색"
                    value={accent}
                    onChange={setAccent}
                    options={ACCENT_OPTIONS.map(o => ({
                        value: o.value,
                        label: (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, verticalAlign: 'middle' }}>
                                <span aria-hidden="true" style={{
                                    width: 12, height: 12, borderRadius: '50%', flexShrink: 0,
                                    background: (resolvedTheme === 'dark' ? o.darkMode : o.light).main,
                                }} />
                                {o.label}
                            </span>
                        ),
                    }))}
                />
            </div>

            <div style={{ borderTop: `1px solid ${colors.border.light}`, margin: '4px 0' }} />

            <div style={styles.designChoice}>
                <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary }}>모달 등장 효과</Text>
                <SegmentedControl block={false} aria-label="모달 등장 효과" value={modalMotion} onChange={setModalMotion}
                    options={[{ value: 'fade', label: '서서히' }, { value: 'scale', label: '커지기' }]} />
            </div>

            <div style={{ borderTop: `1px solid ${colors.border.light}`, margin: '4px 0' }} />

            <div style={styles.notifRow}>
                <div>
                    <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block' }}>계절 효과</Text>
                    <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>이 브라우저의 홈 화면에 적용돼요</Text>
                </div>
                <Switch className="reserve-preference-switch" size="small" aria-label="계절 효과" checked={seasonEffectEnabled} onChange={handleSeasonEffectToggle} />
            </div>
        </div>
    );
};

export { NotificationSection, StoreDraftSection, AppearanceSection };
