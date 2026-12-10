import { useId } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useStore } from 'zustand';
import { getLocalAiConversation } from '../../store/localAiConversation';
import Avatar from '../common/Avatar';
import FormSelect from '../common/FormSelect';
import { getMessengerImageUrl } from './messengerImages';
import ChatPreferences from './ChatPreferences';

const CONTEXT_OPTIONS = [
    { value: 'continue', label: '대화 이어가기' },
    { value: 'single', label: '이번 질문만' },
];

function cacheLabel(cache) {
    const format = value => value.toLocaleString('ko-KR');
    const percent = cache.measuredInputTokens > 0
        ? ` (${(cache.readTokens / cache.measuredInputTokens * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%)` : '';
    const reads = cache.measuredResponses === 0 ? '읽기 수치 미보고'
        : `읽기 ${format(cache.readTokens)}/${format(cache.measuredInputTokens)}토큰${percent}`;
    const writes = cache.writtenTokens == null ? '쓰기 수치 미보고' : `보고된 쓰기 ${format(cache.writtenTokens)}토큰`;
    return `${reads} · ${writes}`;
}

function AiContextPreference({ memberId, providerName, cacheUsage }) {
    const id = useId();
    const hintId = `${id}-hint`;
    const conversation = getLocalAiConversation(memberId);
    const enabled = useStore(conversation.state, state => state.contextEnabled);
    const shared = enabled ? '직전 문답과 선택한 가게·조회 조건을' : '지금 질문만';
    const destination = providerName ? ` ${providerName}로` : '';
    const hasCacheUsage = cacheUsage && (cacheUsage.measuredResponses > 0 || cacheUsage.writtenTokens != null);
    return <div className="reserve-chat-preferences">
        <label htmlFor={id}>보낼 내용</label>
        <FormSelect id={id} aria-label="AI 대화 문맥" aria-describedby={hintId} options={CONTEXT_OPTIONS} value={enabled ? 'continue' : 'single'}
            onChange={value => conversation.setContextEnabled(value === 'continue')} />
        <p id={hintId}>{shared}{destination} 보내요.</p>
        {hasCacheUsage && <details className="reserve-messenger-cache-usage">
            <summary>캐시 사용량</summary>
            <p>{cacheLabel(cacheUsage)}</p>
        </details>}
    </div>;
}
const cacheUsageType = PropTypes.shape({
    measuredResponses: PropTypes.number.isRequired, unreportedResponses: PropTypes.number.isRequired,
    measuredInputTokens: PropTypes.number.isRequired, readTokens: PropTypes.number.isRequired, writtenTokens: PropTypes.number,
});
AiContextPreference.propTypes = {
    memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, providerName: PropTypes.string, cacheUsage: cacheUsageType,
};

export default function MessengerSettings({ user, notificationControl, showAiPreferences = false, aiProviderName, aiCacheUsage, headingLevel = 2 }) {
    const titleId = useId();
    const environmentId = useId();
    const aiId = useId();
    const Heading = `h${headingLevel}`;
    const Subheading = `h${headingLevel + 1}`;
    const name = typeof user?.name === 'string' ? user.name.trim() : '';
    const email = typeof user?.email === 'string' ? user.email.trim() : '';
    const imageSource = getMessengerImageUrl(user?.profileImageUrl) || getMessengerImageUrl(user?.profileImage);
    // URL만 검증하고 크롭·정렬·오류 표시는 공통 Avatar에 맡긴다.
    // 프론트 자산 경로는 업로드 API 경로로 변환하지 않도록 절대 주소로 전달한다.
    const profileSource = imageSource ? new URL(imageSource, window.location.origin).href : null;
    const profileKey = JSON.stringify([user?.id ?? email, user?.role ?? null, imageSource]);

    return (
        <section className="reserve-messenger-settings" aria-labelledby={titleId}>
            <header className="reserve-messenger-settings-heading">
                <Heading id={titleId}>설정</Heading>
            </header>
            <div className="reserve-messenger-settings-scroll">
                <section className="reserve-messenger-settings-profile" aria-label="내 계정">
                    <div className="reserve-messenger-settings-avatar" aria-hidden="true">
                        <Avatar key={profileKey} src={profileSource} size={64} draggable={false} referrerPolicy="no-referrer" />
                    </div>
                    <div className="reserve-messenger-settings-copy">
                        <strong className="reserve-messenger-settings-name">{name || '내 계정'}</strong>
                        {email && <p className="reserve-messenger-settings-email">{email}</p>}
                        <Link className="reserve-messenger-settings-link" to="/my-page">내 정보 관리</Link>
                    </div>
                </section>
                <section className="reserve-messenger-settings-environment" aria-labelledby={environmentId}>
                        <Subheading id={environmentId}>대화 환경</Subheading>
                        <ChatPreferences />
                        {notificationControl || null}
                </section>
                {showAiPreferences && user?.id != null && <section className="reserve-messenger-settings-environment" aria-labelledby={aiId}>
                    <Subheading id={aiId}>AI 도우미</Subheading>
                    <AiContextPreference memberId={user.id} providerName={aiProviderName} cacheUsage={aiCacheUsage} />
                </section>}
            </div>
        </section>
    );
}

MessengerSettings.propTypes = {
    user: PropTypes.shape({ id: PropTypes.oneOfType([PropTypes.number, PropTypes.string]), role: PropTypes.string, name: PropTypes.string, email: PropTypes.string, profileImage: PropTypes.string, profileImageUrl: PropTypes.string }),
    notificationControl: PropTypes.node,
    showAiPreferences: PropTypes.bool,
    aiProviderName: PropTypes.string,
    aiCacheUsage: cacheUsageType,
    headingLevel: PropTypes.oneOf([1, 2]),
};
