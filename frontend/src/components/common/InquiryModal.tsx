/*
 * 로그인·정지 상태와 무관하게 문의를 허용하고 비회원은 별도 연락 정보를 입력받는다.
 */
import { useRef, useState } from 'react';
import { Typography } from 'antd';
import { FormField } from './FormModal';
import MailDraftModal from './MailDraftModal';
import FormInput from './FormInput';
import FormTextArea from './FormTextArea';
import SegmentedGrid from './SegmentedGrid';
import useAuthStore from '../../store/useAuthStore';
import { useMessage } from '../../hooks';
import { previewMailDraft, sendMailDraft } from '../../services/mailService';
import { API_ENDPOINTS } from '../../constants';
import { EMAIL_REGEX } from '../../utils/validation';
import { colors, fontSize } from '../../styles/tokens';

const { Text } = Typography;

// 서버가 Inquiry.InquiryCategory의 이름으로 문의 유형을 확인해요.
const CATEGORY_OPTIONS = [
    { value: 'RESERVATION', label: '예약' },
    { value: 'PAYMENT', label: '결제' },
    { value: 'REFUND', label: '환불' },
    { value: 'STORE', label: '가게' },
    { value: 'AD', label: '광고' },
    { value: 'REVIEW', label: '리뷰' },
    { value: 'ACCOUNT', label: '계정' },
    { value: 'ETC', label: '기타' },
] as const;

type Category = typeof CATEGORY_OPTIONS[number]['value'];
type Inquiry = { category: Category; title: string; content: string; guestName?: string; guestEmail?: string };
type Errors = Partial<Record<Exclude<keyof Inquiry, 'category'>, string>>;
type InquiryProps = {
    open: boolean;
    onClose: () => void;
    guard?: { current: () => boolean; onReceived: (result: unknown, request: Inquiry) => boolean };
};

const InquiryModal = ({ open, onClose, guard }: InquiryProps) => {
    const { isLoggedIn, user } = useAuthStore();
    const { message } = useMessage();

    const [category, setCategory] = useState<Category>('ETC');
    const [title, setTitle] = useState('');
    const [content, setContent] = useState('');
    const [guestName, setGuestName] = useState('');
    const [guestEmail, setGuestEmail] = useState('');
    const [sending, setSending] = useState(false);
    const submitting = useRef(false);
    const previewedEmail = useRef<string | null | undefined>(null);
    const [errors, setErrors] = useState<Errors>({});
    const clearError = (field: keyof Errors) => setErrors(prev => prev[field] ? { ...prev, [field]: undefined } : prev);

    const reset = () => {
        setCategory('ETC'); setTitle(''); setContent(''); setGuestName(''); setGuestEmail(''); setErrors({});
    };
    const handleClose = () => { if (!sending) { onClose(); reset(); } };

    const validate = () => {
        const next: Errors = {};
        if (!isLoggedIn) {
            if (!guestName.trim()) next.guestName = '이름을 입력해주세요.';
            if (!guestEmail.trim() || !EMAIL_REGEX.test(guestEmail.trim())) {
                next.guestEmail = '올바른 이메일을 입력해주세요.';
            }
        }
        if (!title.trim()) next.title = '제목을 입력해주세요.';
        if (!content.trim()) next.content = '문의 내용을 입력해주세요.';
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const buildRequest = (): Inquiry => ({
        category, title: title.trim(), content: content.trim(),
        ...(!isLoggedIn && { guestName: guestName.trim(), guestEmail: guestEmail.trim() }),
    });
    const handleSubmit = async (photos: File[]) => {
        if (sending || submitting.current) return;
        if (guard && (!guard.current() || previewedEmail.current !== useAuthStore.getState().user?.email)) {
            message.warning('회신 주소와 로그인 상태를 다시 확인해 주세요.');
            return;
        }
        submitting.current = true;
        setSending(true);
        try {
            const request = buildRequest();
            const result = await sendMailDraft(API_ENDPOINTS.INQUIRY.CREATE, request, photos);
            if (guard && !guard.current()) return;
            if (guard && !guard.onReceived(result, request)) {
                message.warning('접수 결과를 확인하지 못했어요. 다시 보내기 전에 내 문의를 확인해 주세요.');
                return;
            }
            message.success(isLoggedIn
                ? '문의가 접수되었어요. 등록하신 이메일로 회신드릴게요.'
                : '문의가 접수되었어요. 입력하신 이메일로 회신드릴게요.');
            handleClose();
        } catch {
            if (!guard) message.error('문의 등록에 실패했어요.');
            else if (guard.current()) message.error('접수 결과를 확인하지 못했어요. 내 문의를 먼저 확인해 주세요.');
        } finally {
            submitting.current = false;
            setSending(false);
        }
    };

    return (
        <MailDraftModal title="문의하기" open={open} onClose={handleClose}
            validate={validate} onSend={handleSubmit} sending={sending}
            navigationDirty={Boolean(title.trim() || content.trim() || (!isLoggedIn && (guestName.trim() || guestEmail.trim())))}
            loadPreview={signal => {
                if (guard && !guard.current()) return Promise.reject(new Error('확인 시간이 지났어요.'));
                previewedEmail.current = user?.email;
                return previewMailDraft(API_ENDPOINTS.INQUIRY.PREVIEW, buildRequest(), signal);
            }}
            previewFields={[
                { label: '회신 이메일', value: isLoggedIn ? user?.email : guestEmail.trim() },
                { label: '문의 유형', value: CATEGORY_OPTIONS.find(option => option.value === category)?.label },
                { label: '제목', value: title.trim() },
            ]}>
            {!isLoggedIn && (
                <div style={{ display: 'flex', gap: 10 }}>
                    <div style={{ flex: 1 }}>
                        <FormField label="이름" error={errors.guestName}>
                            <FormInput placeholder="이름" value={guestName}
                                onChange={(e) => { setGuestName(e.target.value); clearError('guestName'); }} maxLength={50} />
                        </FormField>
                    </div>
                    <div style={{ flex: 1.4 }}>
                        <FormField label="이메일" error={errors.guestEmail}>
                            <FormInput placeholder="example@email.com" value={guestEmail}
                                onChange={(e) => { setGuestEmail(e.target.value); clearError('guestEmail'); }} maxLength={100} />
                        </FormField>
                    </div>
                </div>
            )}
            <FormField label="문의 유형">
                <SegmentedGrid className="reserve-inquiry-types" aria-label="문의 유형" value={category}
                    onChange={setCategory} options={CATEGORY_OPTIONS} columns={4} gap={8} />
            </FormField>
            <FormField label="제목" error={errors.title}>
                <FormInput placeholder="문의 제목을 입력하세요" value={title}
                    onChange={(e) => { setTitle(e.target.value); clearError('title'); }} maxLength={200} showCount />
            </FormField>
            <FormField label="내용" error={errors.content}>
                <FormTextArea rows={6} placeholder="문의하실 내용을 자세히 적어주세요."
                    value={content} onChange={(e) => { setContent(e.target.value); clearError('content'); }}
                    maxLength={2000} showCount />
            </FormField>
            {!isLoggedIn && (
                <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>
                    비회원 문의는 입력하신 이메일로 답변을 보내드려요.
                </Text>
            )}
        </MailDraftModal>
    );
};

export default InquiryModal;
