import { useId } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useStore } from 'zustand';
import { useChatFlag } from '../../hooks/useChatPreferences';
import { getLocalAiConversation, memorySizes } from '../../store/localAiConversation';
import Avatar from '../common/Avatar';
import AnimatedContent from '../common/AnimatedContent';
import CollapsibleContent from '../common/CollapsibleContent';
import Disclosure from '../common/Disclosure';
import FormSelect from '../common/FormSelect';
import FilterMenu from '../common/FilterMenu';
import { replyMode } from './aiReplyOptions';
import PreferenceSwitch from '../common/PreferenceSwitch';
import { getMessengerImageUrl } from './messengerImages';
import ChatPreferences from './ChatPreferences';
import ChatPrivacySettings from './ChatPrivacySettings';

const SPEED_OPTIONS = [
    { value: 'normal', label: '보통' },
    { value: 'fast', label: '빠름' },
];
const CONTEXT_OPTIONS = [
    { value: 'short', label: '짧게' },
    { value: 'balanced', label: '균형' },
    { value: 'wide', label: '넓게' },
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

function ChatSwitch({ name, label }) {
    const [checked, setChecked] = useChatFlag(name);
    return <div className="reserve-chat-setting-switch">
        <span>{label}</span>
        <PreferenceSwitch instant aria-label={label} checked={checked} onChange={setChecked} />
    </div>;
}
ChatSwitch.propTypes = { name: PropTypes.oneOf(['preview', 'progress', 'sound', 'quiet']).isRequired, label: PropTypes.string.isRequired };

function CreditUsage({ credits, offline }) {
    const { fiveHoursUsed, fiveHoursLimit, weekUsed, weekLimit } = credits;
    const remaining = (used, limit) => Math.max(0, limit - used).toLocaleString('ko-KR', { maximumFractionDigits: 3, roundingMode: 'floor' });
    return <div className="reserve-chat-preferences">
        <strong>프로 크레딧</strong>
        <p>최근 5시간 · {remaining(fiveHoursUsed, fiveHoursLimit)} / {fiveHoursLimit} 남음</p>
        <p>최근 7일 · {remaining(weekUsed, weekLimit)} / {weekLimit} 남음</p>
        <p>{offline ? '무료 모드에서는 크레딧을 쓰지 않아요.' : '모델과 실제 토큰 사용량에 따라 차감해요.'}</p>
    </div>;
}

const creditsType = PropTypes.shape({
    fiveHoursUsed: PropTypes.number.isRequired, fiveHoursLimit: PropTypes.number.isRequired,
    weekUsed: PropTypes.number.isRequired, weekLimit: PropTypes.number.isRequired,
});
CreditUsage.propTypes = { credits: creditsType.isRequired, offline: PropTypes.bool };

function AiPreferences({ memberId, providerName, cacheUsage, credits, offline, localModel }) {
    const id = useId();
    const speedId = useId();
    const speedHintId = useId();
    const hintId = `${id}-hint`;
    const conversation = getLocalAiConversation(memberId);
    const enabled = useStore(conversation.state, state => state.contextEnabled);
    const speed = useStore(conversation.state, state => state.speed);
    const effort = useStore(conversation.state, state => state.effort);
    const localOnly = useStore(conversation.state, state => state.localOnly);
    const { mode, modes, label } = replyMode(effort, localOnly, localModel);
    const memory = useStore(conversation.state, state => state.memory);
    const busy = useStore(conversation.state, state => Boolean(state.pendingId || state.clearing));
    const shared = enabled ? '직전 문답과 선택한 가게·조회 조건을' : '지금 질문만';
    const destination = localOnly ? ' 로컬 모델에' : providerName ? ` ${providerName}로` : '';
    const memoryHint = (enabled ? `최근 ${memorySizes[memory]}개 문답에서 가게를 찾아요. ` : '') + `${shared}${destination} 보내요.`;
    const fast = speed === 'fast';
    const hasCacheUsage = cacheUsage && (cacheUsage.measuredResponses > 0 || cacheUsage.writtenTokens != null);
    return <>
        <div className="reserve-chat-setting-grid">
            <div className="reserve-chat-preferences">
                <label htmlFor={speedId}>답변 표시 속도</label>
                <FormSelect id={speedId} aria-label="답변 표시 속도" aria-describedby={fast ? speedHintId : undefined} options={SPEED_OPTIONS} value={speed}
                    disabled={busy} onChange={conversation.setSpeed} />
            </div>
            <div className="reserve-chat-preferences">
                <label htmlFor={id}>대화 기억 범위</label>
                <FormSelect id={id} aria-label="대화 기억 범위" aria-describedby={hintId} options={CONTEXT_OPTIONS} value={enabled ? memory : 'single'}
                    onChange={value => {
                        if (value !== 'single') conversation.setMemory(value);
                        conversation.setContextEnabled(value !== 'single');
                    }} />
            </div>
        </div>
        <AnimatedContent as="p" id={hintId} motionKey={memoryHint} aria-live="polite">{memoryHint}</AnimatedContent>
        <CollapsibleContent open={fast} animateOnMount={false} bodyClassName="reserve-chat-setting-hint">
            <p id={speedHintId}>답변이 준비되면 바로 보여줘요. 추가 차감은 없어요.</p>
        </CollapsibleContent>
        <div className="reserve-chat-setting-switch">
            <span>답변 방식</span>
            <FilterMenu value={mode} options={modes} onChange={conversation.setEffort}
                placement="topRight" className="reserve-chat-effort" disabled={busy} aria-label={`답변 방식, ${label}`} />
        </div>
        <ChatSwitch name="progress" label="진행 애니메이션" />
        {credits && <CreditUsage credits={credits} offline={offline} />}
        {hasCacheUsage && <Disclosure label="캐시 사용량">
            <p>{cacheLabel(cacheUsage)}</p>
        </Disclosure>}
    </>;
}
const cacheUsageType = PropTypes.shape({
    measuredResponses: PropTypes.number.isRequired, unreportedResponses: PropTypes.number.isRequired,
    measuredInputTokens: PropTypes.number.isRequired, readTokens: PropTypes.number.isRequired, writtenTokens: PropTypes.number,
});
AiPreferences.propTypes = {
    credits: creditsType, offline: PropTypes.bool, localModel: PropTypes.string,
    memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, providerName: PropTypes.string, cacheUsage: cacheUsageType,
};

export default function MessengerSettings({ user, notificationControl, showAiPreferences = false, aiProviderName, aiCacheUsage, aiCredits, aiOffline, aiLocalModel,
    onViewHistory, onViewAiHistory, aiButtonRef, scrollRef, headingLevel = 2 }) {
    const titleId = useId();
    const environmentId = useId();
    const aiId = useId();
    const notificationId = useId();
    const privacyId = useId();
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
            <div className="reserve-messenger-settings-scroll" ref={scrollRef}>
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
                    <p>이 기기의 채팅에만 적용돼요. 앱의 포인트 색은 바뀌지 않아요.</p>
                </section>
                {showAiPreferences && user?.id != null && <section className="reserve-messenger-settings-environment" aria-labelledby={aiId}>
                    <Subheading id={aiId}>AI 도우미</Subheading>
                    <AiPreferences memberId={user.id} providerName={aiProviderName} cacheUsage={aiCacheUsage} credits={aiCredits} offline={aiOffline} localModel={aiLocalModel} />
                </section>}
                {(user?.id != null || Boolean(notificationControl)) && <section className="reserve-messenger-settings-environment" aria-labelledby={notificationId}>
                    <Subheading id={notificationId}>알림</Subheading>
                    {notificationControl || null}
                    {user?.id != null && <>
                        {Boolean(notificationControl) && <ChatSwitch name="sound" label="PC 알림음" />}
                        <ChatSwitch name="preview" label="메시지 미리보기" />
                        <p>대화 목록에 최근 메시지를 표시해요.</p>
                        {Boolean(notificationControl) && <>
                            <ChatSwitch name="quiet" label="방해 금지" />
                            <p>이 브라우저에서 채팅 알림을 받지 않아요.</p>
                        </>}
                    </>}
                </section>}
                {user?.id != null && <section className="reserve-messenger-settings-environment" aria-labelledby={privacyId}>
                    <Subheading id={privacyId}>개인정보</Subheading>
                    <ChatPrivacySettings key={user.id} memberId={user.id} onViewHistory={onViewHistory}
                        onViewAiHistory={showAiPreferences ? onViewAiHistory : undefined} aiButtonRef={aiButtonRef} />
                </section>}
            </div>
        </section>
    );
}

MessengerSettings.propTypes = {
    user: PropTypes.shape({ id: PropTypes.oneOfType([PropTypes.number, PropTypes.string]), role: PropTypes.string, name: PropTypes.string, email: PropTypes.string, profileImage: PropTypes.string, profileImageUrl: PropTypes.string }),
    notificationControl: PropTypes.node,
    onViewHistory: PropTypes.func,
    onViewAiHistory: PropTypes.func,
    aiButtonRef: PropTypes.object,
    scrollRef: PropTypes.object,
    showAiPreferences: PropTypes.bool,
    aiCredits: creditsType, aiOffline: PropTypes.bool, aiLocalModel: PropTypes.string,
    aiProviderName: PropTypes.string,
    aiCacheUsage: cacheUsageType,
    headingLevel: PropTypes.oneOf([1, 2]),
};
