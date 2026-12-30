import { PageTitle, PageDescription } from '../../components/common/PageTypography';
import React, { useEffect } from "react";
import { useMatch, useNavigate, useSearchParams } from "react-router-dom";
import api from "../../api/axios";
import useAuthStore from "../../store/useAuthStore";
import { Form, Typography, Flex } from 'antd';
import { PageContainer, Button, FormInput } from '../../components/common';
import SignupAgreements from './SignupAgreements';
import marketingReceipt from '../../utils/marketingReceipt';
import TextLink from '../../components/common/TextLink';
import { UserOutlined } from '../../components/common/icons';
import { useMessage, useEmailVerification, useFormErrors } from '../../hooks';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { API_ENDPOINTS } from '../../constants';
import { VALIDATION_RULES } from '../../utils/validation';
import { SCROLL_TO_FIRST_ERROR } from '../../utils/form';
import { fontSize, animation } from '../../styles/tokens';
import VerificationTime from '../../components/common/VerificationTime';

const { Text } = Typography;

const ConsentPreview = import.meta.env.DEV ? React.lazy(() => import('./SignupConsentPreview')) : null;

const Signup = () => {
    const visible = useMatch('/signup');
    const [params] = useSearchParams();
    const requested = Boolean(ConsentPreview && typeof window !== 'undefined'
        && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
        && params.get('consent-preview') === '1');
    // 약관의 쿼리는 무시하고 가입 화면에 돌아왔을 때만 시연과 실제 폼을 전환해요.
    const [preview, setPreview] = React.useState(requested);
    if (visible && preview !== requested) setPreview(requested);
    return preview && ConsentPreview ? <ConsentPreview /> : <SignupForm />;
};

const SignupForm = () => {
    const navigate = useNavigate();
    const [form] = Form.useForm();
    const { message } = useMessage();
    const { isLoggedIn, isLoggingOut, authRestoring, sessionRevision } = useAuthStore();
    useDocumentTitle('회원가입');

    const {
        isCodeSent, isVerified,
        sendLoading, verifyLoading,
        sendCode, verifyCode, getVerificationTicket,
        timerInfo,
    } = useEmailVerification({
        sendEndpoint:   API_ENDPOINTS.EMAIL.SEND_CODE,
        verifyEndpoint: API_ENDPOINTS.EMAIL.VERIFY_CODE,
        form,
        emailFieldName: 'email',
        codeFieldName:  'verificationCode',
    });

    const [submitLoading, setSubmitLoading] = React.useState(false);
    const [agreements, setAgreements] = React.useState({ terms: false, privacy: false, marketing: false });
    // 약관은 Form.Item 이 아니라 Form 밖의 체크박스 묶음이라 rules 로 못 잡는다.
    // 그렇다고 토스트로 밀면 약관 블록에서 눈을 떼야 이유를 볼 수 있다 — 블록 아래에 붙인다.
    const { errors: agreeErrors, validate: agreeValidate, clearError: clearAgreeError } = useFormErrors();
    const allRequired = agreements.terms && agreements.privacy;
    const submitting = React.useRef(false);
    const sessionBusy = isLoggedIn || isLoggingOut || authRestoring;
    const locked = submitLoading || sessionBusy;
    const isCurrent = () => {
        const current = useAuthStore.getState();
        return current.sessionRevision === sessionRevision && !current.isLoggedIn && !current.isLoggingOut;
    };

    useEffect(() => {
        if (isLoggedIn) navigate('/', { replace: true });
    }, [isLoggedIn, navigate]);

    const onSignupSubmit = async (values) => {
        if (submitting.current || !isCurrent() || useAuthStore.getState().authRestoring) return;
        // 버튼을 누른 뒤 Form 검증 중에도 인증이 만료될 수 있어 제출 시 다시 확인한다.
        const verificationTicket = getVerificationTicket();
        if (!verificationTicket) {
            form.setFields([{ name: 'verificationCode', errors: ['이메일 인증을 다시 진행해주세요.'] }]);
            return;
        }
        if (!agreeValidate((e) => {
            if (!allRequired) e.agreements = '필수 약관에 동의해주세요.';
        })) return;

        submitting.current = true;
        setSubmitLoading(true);
        try {
            const res = await api.post(API_ENDPOINTS.AUTH.SIGNUP, {
                name:            values.name.trim(),
                email:           values.email.trim(),
                verificationTicket,
                password:        values.password,
                passwordConfirm: values.confirmPassword,
                termsAgreed: allRequired,
                marketingAgreed: agreements.marketing,
            });
            if (!isCurrent()) return;
            if (res) {
                const { login } = useAuthStore.getState();
                const { marketingConsentOn, ...account } = res;
                login(account);
                const welcome = `${account.name || ''}님, 환영해요!`;
                message.success(account.marketingAgreed ? `${welcome} ${marketingReceipt(true, marketingConsentOn)}` : welcome);
                // 가입 완료 → 홈. 홈으로 가는 다른 이동(로고·로그아웃)과 같은 방향.
                navigate('/', { replace: true, state: { reserveRouteMotion: 'from-left' } });
            } else {
                navigate('/login', { state: { signupSuccess: true } });
            }
        } catch (err) {
            if (!isCurrent() || err?.isSessionExpired || err?.isStaleSession) return;
            const msg = typeof err === 'string' ? err : err?.message;
            message.error(msg || '가입에 실패했어요.');
        } finally {
            submitting.current = false;
            setSubmitLoading(false);
        }
    };

    return (
        <PageContainer size="sm" paddingTop="60px" center>
            <div className="fade-in-up">
                <PageTitle aria-label="회원가입" className="reserve-auth-title" style={styles.title}><UserOutlined aria-hidden="true" /></PageTitle>
                <PageDescription style={styles.subtitle}>간편한 가입으로 예약을 시작하세요</PageDescription>

                <Form name="signup" form={form} onFinish={onSignupSubmit} layout="vertical" size="large" requiredMark={false}
                      scrollToFirstError={SCROLL_TO_FIRST_ERROR}>

                    {/* 이름 */}
                    <Form.Item name="name" rules={[{ required: true, message: '이름을 입력해주세요' }]}>
                        <FormInput name="name" autoComplete="name" placeholder="이름" />
                    </Form.Item>

                    {/* 이메일 + 코드발송 */}
                    <Form.Item name="email" rules={VALIDATION_RULES.email}>
                        <FormInput.WithButton
                            type="email"
                            name="email"
                            autoComplete="email"
                            placeholder="이메일 주소"
                            disabled={locked || isVerified}
                            buttonText={isCodeSent ? '재발송' : '코드발송'}
                            buttonWidthLabel="코드발송"
                            buttonLoading={sendLoading}
                            buttonDisabled={locked || isVerified || verifyLoading}
                            onButtonClick={sendCode}
                        />
                    </Form.Item>

                    {/* 인증번호 (코드 발송 후 표시) */}
                    {isCodeSent && (
                        <Form.Item
                            name="verificationCode"
                            rules={[{ required: true, message: '인증번호를 입력해주세요' }]}
                            style={{ animation: animation.slideUpIn }}
                            extra={timerInfo && <VerificationTime text={timerInfo.text} warning={timerInfo.isWarning} />}
                        >
                            <FormInput.WithButton
                                name="verificationCode"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                placeholder="6자리 인증번호"
                                disabled={locked || isVerified}
                                buttonText={isVerified ? '인증됨' : '확인'}
                                buttonWidthLabel="인증됨"
                                buttonLoading={verifyLoading}
                                buttonDisabled={locked || isVerified || sendLoading}
                                onButtonClick={verifyCode}
                                verified={isVerified}
                            />
                        </Form.Item>
                    )}

                    {/* 비밀번호 */}
                    <Form.Item name="password" rules={VALIDATION_RULES.password}>
                        <FormInput type="password" name="password" autoComplete="new-password" placeholder="비밀번호 (8자 이상, 영문+숫자)" />
                    </Form.Item>

                    {/* 비밀번호 확인 */}
                    <Form.Item
                        name="confirmPassword"
                        dependencies={["password"]}
                        rules={[
                            { required: true, message: '비밀번호 확인을 입력해주세요' },
                            ({ getFieldValue }) => ({
                                validator(_, value) {
                                    if (!value || getFieldValue('password') === value) return Promise.resolve();
                                    return Promise.reject(new Error('비밀번호가 일치하지 않아요'));
                                },
                            }),
                        ]}
                    >
                        <FormInput type="password" name="confirmPassword" autoComplete="new-password" placeholder="비밀번호 확인" />
                    </Form.Item>

                    <SignupAgreements value={agreements} disabled={locked}
                        onChange={next => { setAgreements(next); clearAgreeError('agreements'); }}
                        error={agreeErrors.agreements} />

                    <div style={{ marginTop: '20px' }}>
                        <Button
                            variant="primary"
                            htmlType="submit"
                            icon={<UserOutlined />}
                            loading={submitLoading}
                            block
                            disabled={sessionBusy || !isVerified}
                        >
                            가입 완료
                        </Button>
                    </div>
                </Form>

                <Flex align="center" justify="center" gap={4} style={{ marginTop: '32px' }}>
                    <Text type="secondary" style={{ fontSize: fontSize.base }}>이미 계정이 있으신가요?</Text>
                    <TextLink to="/login" tone="accent">로그인</TextLink>
                </Flex>
            </div>
        </PageContainer>
    );
};

const styles = {
    title: {
        marginBottom: '12px',
    },
    subtitle: {
        display: 'block',
        marginBottom: '40px',
    },
};

export default Signup;
