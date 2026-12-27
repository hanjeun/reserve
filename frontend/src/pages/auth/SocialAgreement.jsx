import { PageTitle, PageDescription } from '../../components/common/PageTypography';
import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Typography, Checkbox } from 'antd';
import { PageContainer, Button } from '../../components/common';
import FieldRequirement from '../../components/common/FieldRequirement';
import TextLink from '../../components/common/TextLink';
import { useMessage } from '../../hooks';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import { consumeRedirect, clearRedirect } from '../../utils/redirect';
import { API_ENDPOINTS } from '../../constants';
import { agreement as A } from '../../styles/tokens';

const { Text } = Typography;

const SocialAgreement = () => {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const { message } = useMessage();
    const { logout, updateUser, user } = useAuthStore();
    useDocumentTitle('서비스 이용 동의');

    const [agreements, setAgreements] = useState({ terms: false, privacy: false, marketing: false });
    const [loading, setLoading] = useState(false);

    const allRequired = agreements.terms && agreements.privacy;
    const allChecked  = allRequired && agreements.marketing;

    const handleAll = (checked) => setAgreements({ terms: checked, privacy: checked, marketing: checked });

    const handleSubmit = async () => {
        // 필수 동의 검사는 아래 "시작하기" 버튼의 disabled={!allRequired} 가 이미 막는다 —
        // 여기서 다시 검사해도 도달할 수 없는 죽은 코드라 지운다.
        // (죽은 검사를 남겨두면 "검증이 여기 있다"고 오해해서 진짜 관문을 못 찾는다)
        setLoading(true);
        try {
            // marketingAgreed(선택) 여부를 서버에 전달
            await api.post(API_ENDPOINTS.AUTH.AGREE_TERMS, {
                marketingAgreed: agreements.marketing,
            });
            // 로컬 스토어도 동기화 (termsAgreed + marketingAgreed 반영)
            updateUser({ ...user, termsAgreed: true, marketingAgreed: agreements.marketing });
            if (params.get('remember') === '1') {
                navigate('/oauth2/callback?remember=1', { replace: true });
                return;
            }
            message.success('환영해요! RESERVE를 시작해보세요.');
            // 약관 동의 완료 후 저장된 복귀 경로로 이동한다.

            const target = consumeRedirect();
            // 가려던 곳이 있으면 이어서(오른쪽에서), 없으면 홈으로(왼쪽에서).
            navigate(target || '/', { replace: true, state: { reserveRouteMotion: target ? 'from-right' : 'from-left' } });
        } catch {
            message.error('오류가 발생했어요. 다시 시도해주세요.');
        } finally {
            setLoading(false);
        }
    };

    const handleLogout = () => {
        // 동의를 거절하고 나가는 경우라 복귀 경로도 같이 버린다(다음 로그인 때 엉뚜한 곳으로 가는 걸 방지)
        clearRedirect();
        logout();
        navigate('/login', { replace: true });
    };

    return (
        <PageContainer size="sm" paddingTop="80px">
            <div style={{ maxWidth: 400, margin: '0 auto' }}>
                <PageTitle style={styles.title}>RESERVE 서비스 이용 동의</PageTitle>
                <PageDescription style={styles.subtitle}>
                    서비스 시작을 위해 아래 약관에 동의해주세요.
                </PageDescription>

                <div style={A.section}>
                    <button type="button" style={{ ...A.allRow, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', width: '100%' }}
                        onClick={() => handleAll(!allChecked)}>
                        <Checkbox style={{ flexShrink: 0 }} checked={allChecked} onChange={e => handleAll(e.target.checked)} />
                        <Text style={A.allText}>RESERVE 서비스 이용에 모두 동의해요</Text>
                    </button>
                    <div style={A.divider} />

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div style={A.itemRow}>
                            <button type="button" style={{ ...A.itemLeft, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
                                onClick={() => setAgreements(p => ({ ...p, terms: !p.terms }))}>
                                <Checkbox checked={agreements.terms} onChange={e => setAgreements(p => ({ ...p, terms: e.target.checked }))} />
                                <Text style={A.itemText}><FieldRequirement required /> 서비스 이용약관</Text>
                            </button>
                            <TextLink to="/terms" style={A.viewLink} aria-label="서비스 이용약관 보기">보기</TextLink>
                        </div>
                        <div style={A.itemRow}>
                            <button type="button" style={{ ...A.itemLeft, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
                                onClick={() => setAgreements(p => ({ ...p, privacy: !p.privacy }))}>
                                <Checkbox checked={agreements.privacy} onChange={e => setAgreements(p => ({ ...p, privacy: e.target.checked }))} />
                                <Text style={A.itemText}><FieldRequirement required /> 개인정보 처리방침</Text>
                            </button>
                            <TextLink to="/privacy" style={A.viewLink} aria-label="개인정보 처리방침 보기">보기</TextLink>
                        </div>
                        <div style={A.itemRow}>
                            <button type="button" style={{ ...A.itemLeft, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
                                onClick={() => setAgreements(p => ({ ...p, marketing: !p.marketing }))}>
                                <Checkbox checked={agreements.marketing} onChange={e => setAgreements(p => ({ ...p, marketing: e.target.checked }))} />
                                <Text style={A.itemText}><FieldRequirement /> 이메일 마케팅 수신 동의</Text>
                            </button>
                        </div>
                    </div>
                </div>

                <Button
                    variant="primary" block
                    style={{ marginTop: 40 }}
                    loading={loading}
                    disabled={!allRequired}
                    onClick={handleSubmit}
                >
                    시작하기
                </Button>

                <Button
                    variant="ghost" block
                    style={{ marginTop: 12 }}
                    onClick={handleLogout}
                >
                    로그아웃
                </Button>
            </div>
        </PageContainer>
    );
};

const styles = {
    title:    { marginBottom: 8, },
    subtitle: { display: 'block', marginBottom: 40, },
};

export default SocialAgreement;
