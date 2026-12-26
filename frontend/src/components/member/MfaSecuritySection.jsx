import { useCallback, useEffect, useId, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Form, Typography } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import FormInput from '../common/FormInput';
import Switch from '../common/PreferenceSwitch';
import CollapsibleContent from '../common/CollapsibleContent';
import IconTool from '../common/IconTool';
import IconToolSkeleton from '../common/IconToolSkeleton';
import SkeletonText from '../common/SkeletonText';
import { EditOutlined, PlusOutlined } from '../common/icons';
import { Bone, DataState } from '../common';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import { revealSecurityPanel } from '../../utils/securityReturn';
import useExitAnimation from '../../hooks/useExitAnimation';
import useReducedMotion from '../../hooks/useReducedMotion';
import useSensitiveAccountAction from '../../hooks/useSensitiveAccountAction';
import LoginMethodFormActions from './LoginMethodFormActions';
import LoginSecurityPanelHeading from './LoginSecurityPanelHeading';
import { LoginMethodSocialProof } from './LoginMethodForms';
import MfaFlow from './MfaFlow';
import styles from './myPageStyles';
import { fontSize, heights, radius } from '../../styles/tokens';
import { mfaCredentialName } from '../../utils/passkey';
import useMessage from '../../hooks/useMessage';

export default function MfaSecuritySection({ loginMethods, disabled = false, resumeRequest, onIntentChange, onSocialProof, onSettingsChange }) {
    const navigate = useNavigate();
    const location = useLocation();
    const { message } = useMessage();
    const sectionRef = useRef(null);
    const groupRef = useRef(null);
    const panelId = useId();
    const flowRef = useRef(null);
    const activeManage = useRef(null);
    const resumed = useRef(null);
    const surfaceRef = useRef(null);
    const returnReveal = useRef(null);
    const revision = useAuthStore(state => state.sessionRevision);
    const role = useAuthStore(state => state.user?.role);
    const policyProof = useSensitiveAccountAction();
    const [load, setLoad] = useState(null);
    const [retry, setRetry] = useState(0);
    const [view, setView] = useState(null);
    const [action, setAction] = useState(null);
    const [panel, setPanel] = useState({ revision, open: location.hash === '#account-security' });
    const currentAction = action?.revision === revision ? action : null;
    const busy = currentAction?.busy || false;
    const status = load?.revision === revision ? load.status : null;
    const loadError = load?.revision === revision ? load.error : null;
    const canChoose = (role === 'USER' || role === 'BUSINESS') && status?.required === false;
    const mandatory = status?.required || status?.loginRequired;
    const needsFactor = mandatory && status.enabled;
    const directManage = Boolean(needsFactor || loginMethods.socialProofFresh);
    const open = panel.revision === revision && panel.open;
    const reducedMotion = useReducedMotion();
    const { shouldRender, isClosing } = useExitAnimation(open, reducedMotion ? 0 : 200);
    const close = () => {
        returnReveal.current?.();
        onIntentChange?.('mfa', false);
        groupRef.current?.querySelector('button.reserve-icon-tool')?.focus({ preventScroll: true });
        setPanel({ revision, open: false });
        if (!useAuthStore.getState().isLoggedIn) navigate('/login');
    };
    useEffect(() => {
        const controller = new AbortController();
        api.get('/api/member/mfa', { signal: controller.signal }).then(value => {
            if (controller.signal.aborted) return;
            setLoad({ revision, status: value });
            onSettingsChange?.(value);
        }).catch(failure => {
            if (controller.signal.aborted) return;
            setLoad({ revision, error: failure });
            onSettingsChange?.(null);
        });
        return () => controller.abort();
    }, [revision, retry, onSettingsChange]);
    useEffect(() => {
        return () => { activeManage.current?.controller.abort(); activeManage.current = null; returnReveal.current?.(); };
    }, [revision]);
    useEffect(() => {
        if (status && location.hash === '#account-security') {
            sectionRef.current?.scrollIntoView?.({ block: 'start' });
            navigate({ pathname: location.pathname, search: location.search, hash: '' }, { replace: true });
        }
    }, [status, location.hash, location.pathname, location.search, navigate]);
    const manage = useCallback(async ({ password } = {}) => {
        if (activeManage.current) return;
        const operation = { controller: new AbortController() };
        activeManage.current = operation;
        setAction({ revision, busy: true });
        try {
            const value = await api.post('/api/member/mfa/manage', { password }, { skipAuthRefresh: true, signal: operation.controller.signal });
            if (!operation.controller.signal.aborted && useAuthStore.getState().sessionRevision === revision) setView({ revision, value });
        } catch (failure) {
            if (!operation.controller.signal.aborted && useAuthStore.getState().sessionRevision === revision
                && !failure.isSessionExpired && !failure.isStaleSession) message.error(failure.message || '인증 수단 관리를 시작하지 못했어요.');
        } finally {
            if (activeManage.current === operation) activeManage.current = null;
            if (!operation.controller.signal.aborted) setAction(previous => previous?.revision === revision ? { ...previous, busy: false } : previous);
        }
    }, [revision, message]);
    const changePolicy = async required => {
        const { user, sessionRevision } = useAuthStore.getState();
        if (activeManage.current || !canChoose || !status.enabled || disabled || open || sessionRevision !== revision || !user) return;
        const operation = { controller: new AbortController() };
        const { signal } = operation.controller;
        const current = () => !signal.aborted && useAuthStore.getState().sessionRevision === revision;
        activeManage.current = operation;
        onIntentChange?.('mfa', true);
        setAction({ revision, busy: true });
        try {
            await policyProof.run(required ? 'MFAON' : 'MFAOFF', undefined, () =>
                useAuthStore.getState().withAuthTransition(() => api.post('/api/member/mfa/login-policy', { required }, {
                    signal, skipAuthRefresh: true, headers: { 'X-Reserve-Member-Id': String(user.id) },
                })));
            if (!current()) return;
            const updated = { ...status, loginRequired: required };
            setLoad({ revision, status: updated });
            onSettingsChange?.(updated);
        } catch (failure) {
            if (current() && failure.name !== 'AbortError' && !failure.isSessionExpired && !failure.isStaleSession) {
                message.error(failure.message || '로그인 인증 설정을 변경하지 못했어요.');
                setRetry(value => value + 1);
            }
        } finally {
            if (activeManage.current === operation) activeManage.current = null;
            if (current()) {
                setAction(null);
                onIntentChange?.('mfa', false);
            }
        }
    };
    const begin = event => {
        if (activeManage.current) return;
        event.currentTarget.focus({ preventScroll: true });
        if (open) {
            if (flowRef.current) flowRef.current.cancel();
            else close();
            return;
        }
        setView(null);
        setAction(null);
        onIntentChange?.('mfa', true);
        setPanel({ revision, open: true });
        if (directManage) void manage();
    };
    useEffect(() => {
        if (!resumeRequest?.key || resumeRequest.revision !== revision || resumeRequest.memberId !== useAuthStore.getState().user?.id
            || resumed.current === resumeRequest.key || !status || disabled || !status.available && !status.enabled) return undefined;
        const frame = requestAnimationFrame(() => {
            resumed.current = resumeRequest.key;
            setPanel({ revision, open: true }); setView(null); setAction(null);
            onIntentChange?.('mfa', true);
            if (directManage) void manage();
            returnReveal.current?.();
            returnReveal.current = revealSecurityPanel(() => surfaceRef.current || sectionRef.current, reducedMotion);
        });
        return () => cancelAnimationFrame(frame);
    }, [resumeRequest, status, disabled, revision, directManage, onIntentChange, manage, reducedMotion]);
    if (status && !status.available && !status.enabled) return null;
    const showPassword = loginMethods.passwordEnabled && !needsFactor;
    const needsSocialProof = !showPassword && !needsFactor && !loginMethods.socialProofFresh;
    const label = status?.enabled ? '패스키·인증 앱 관리' : '패스키·인증 앱 등록';
    const credentialNames = status?.credentials?.map(mfaCredentialName) || [];
    const connection = credentialNames.length ? `${credentialNames.join(' · ')} 연결됨` : '연결됨';
    const choiceCount = needsFactor ? new Set(status.credentials?.map(value => value.kind)).size + Number(status.recoveryCodes > 0) : 0;
    return <div ref={groupRef} role="group" aria-label="패스키 및 인증 앱" data-sentry-block style={{ display: 'contents' }}>
        <div ref={sectionRef} id="account-security" style={styles.loginMethodLabel}>
            <Typography.Text strong>패스키 및 인증 앱</Typography.Text>
            <Typography.Text style={styles.loginMethodHint}>
                {loadError ? '불러오지 못했어요.' : !status ? <SkeletonText pageLoading={false}>등록한 인증 수단</SkeletonText>
                    : mandatory ? status.enabled ? `${connection} · 필수` : '등록 필요' : status.enabled ? `${connection} · 선택 사용` : '연결하지 않음 · 선택 사항'}
            </Typography.Text>
        </div>
        <div style={styles.loginMethodActions}>
            {!status && !loadError ? <IconToolSkeleton pageLoading={false} /> : <IconTool label={label} icon={status?.enabled ? <EditOutlined aria-hidden="true" />
                : <PlusOutlined aria-hidden="true" className={`reserve-login-setup-icon${open ? ' is-open' : ''}`} />}
                disabled={disabled || busy || !status} active={open} expanded={open} controls={panelId} onClick={begin} />}
        </div>
        {loadError && <div style={{ gridColumn: '1 / -1' }}><DataState state="error" title="인증 수단을 불러오지 못했어요." error={loadError}
            compact onRetry={() => setRetry(value => value + 1)} /></div>}
        {shouldRender && !loadError && <div id={panelId} className="reserve-login-security-panel" inert={!open || isClosing ? true : undefined}
            style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateRows: '1fr',
                animation: reducedMotion ? 'none' : !open || isClosing ? 'reserve-feed-replies-exit 200ms ease-in both' : 'reserve-feed-replies-enter 200ms ease-out both' }}>
            <div style={{ minHeight: 0, overflow: 'hidden' }}><div ref={surfaceRef} tabIndex={-1} className="reserve-login-security-surface">
                {!status || busy && directManage ? <div role="status" aria-label="인증 수단을 확인하는 중" aria-busy="true">
                    <LoginSecurityPanelHeading onClose={close} disabled>
                        <Typography.Text strong><SkeletonText pageLoading={false}>{needsFactor ? '추가 인증' : label}</SkeletonText></Typography.Text>
                    </LoginSecurityPanelHeading>
                    <Typography.Paragraph style={{ fontSize: fontSize.sm }}>
                        <SkeletonText pageLoading={false}>등록한 인증 수단으로 본인인지 확인해주세요.</SkeletonText>
                    </Typography.Paragraph>
                    {choiceCount > 0 ? <div className="reserve-login-actions" aria-hidden="true">
                        {Array.from({ length: choiceCount }, (_, index) => <Bone key={index} height={heights.buttonMd} borderRadius={radius.xl} pageLoading={false} />)}
                    </div> : <div className="reserve-mfa-management-actions" aria-hidden="true">
                        <IconToolSkeleton pageLoading={false} />
                    </div>}
                </div> : view?.revision === revision ? <MfaFlow ref={flowRef} initialView={view.value} settings={status} revealOnMount={false}
                    onDone={() => { setRetry(value => value + 1); close(); }} onCancel={() => { setRetry(value => value + 1); close(); }} />
                    : <Form key={revision} aria-label={label} layout="vertical" requiredMark={false} onFinish={needsSocialProof ? undefined : manage}>
                        {needsSocialProof ? <LoginMethodSocialProof title={label}
                            description={`연결된 소셜 계정으로 본인 확인 후 ${status?.enabled ? '인증 수단 관리' : '패스키·인증 앱 등록'} 화면으로 이어져요.`}
                            provider={loginMethods.socialProvider?.toLowerCase()} buttonLabel={`${label} 본인 확인`}
                            disabled={busy || disabled} onConfirm={onSocialProof} onClose={close} /> : <>
                            <LoginSecurityPanelHeading onClose={close} disabled={busy || disabled}><Typography.Text strong>{label}</Typography.Text></LoginSecurityPanelHeading>
                            {showPassword && <Form.Item name="password" label="현재 비밀번호" rules={[{ required: !loginMethods.socialProofFresh, message: '현재 비밀번호를 입력해주세요.' }]}>
                                <FormInput type="password" autoComplete="current-password" maxLength={64} disabled={busy} />
                            </Form.Item>}
                            <LoginMethodFormActions submitLabel={label} submitText="확인" busy={busy} />
                        </>}
                    </Form>}
            </div></div>
        </div>}
        {canChoose && status.enabled && <>
            <div style={styles.loginMethodLabel}><Typography.Text strong>로그인 시 추가 인증 필수</Typography.Text></div>
            <div style={styles.loginMethodActions}>
                <Switch aria-label="로그인 시 추가 인증 필수" checked={Boolean(status.loginRequired)}
                    disabled={disabled || busy || open} onChange={changePolicy} />
            </div>
            <CollapsibleContent open={policyProof.confirming} retainHeight bodyClassName="reserve-login-security-surface" style={{ gridColumn: '1 / -1' }}>
                {policyProof.panel}
            </CollapsibleContent>
        </>}
    </div>;
}
MfaSecuritySection.propTypes = { loginMethods: PropTypes.object.isRequired, disabled: PropTypes.bool,
    resumeRequest: PropTypes.object, onIntentChange: PropTypes.func, onSocialProof: PropTypes.func, onSettingsChange: PropTypes.func };
