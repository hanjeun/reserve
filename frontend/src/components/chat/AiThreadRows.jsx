import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import AiAvatar from './AiAvatar';
import { DataState } from '../common';
import { useChatFlag } from '../../hooks/useChatPreferences';
import { readAiThreads } from '../../utils/localAiHistory';
import { activeAiThreads } from '../../store/localAiConversation';
import ConversationListSkeleton from './ConversationListSkeleton';

export default function AiThreadRows({ access, onOpen, exclusive = false }) {
    const { memberId, sessionRevision } = access;
    const [preview] = useChatFlag('preview');
    const query = useQuery({
        queryKey: ['local-ai-threads', memberId, sessionRevision],
        queryFn: () => readAiThreads(memberId), retry: false, gcTime: 0, staleTime: 0,
    });
    const rows = new Map((query.data ?? []).map(row => [row.threadId, row]));
    for (const row of activeAiThreads(memberId)) {
        if (!(rows.get(row.threadId)?.createdAt > row.createdAt)) rows.set(row.threadId, row);
    }
    if (!rows.size) {
        if (!exclusive) return null;
        if (query.isLoading) return <ConversationListSkeleton />;
        if (query.isError) return <DataState state="error" kind="message" subject="AI 대화" error={query.error}
            onRetry={() => query.refetch()} retrying={query.isFetching} />;
        return <DataState state="empty" kind="message" title="이 기기에 저장된 AI 대화가 없어요." />;
    }
    const sorted = [...rows.values()].sort((a, b) => b.createdAt - a.createdAt);
    return <section aria-label="AI 대화" className="reserve-messenger-support-section sentry-block">
        {sorted.map(({ threadId, question, createdAt }, index) => {
            const time = new Date(createdAt);
            return <button key={threadId} type="button" className="reserve-messenger-row" data-ai-thread={threadId}
                onClick={() => onOpen(threadId)}>
                <AiAvatar />
                <span className="reserve-messenger-row-copy">
                    <span className="reserve-messenger-row-line">
                        <strong className="reserve-messenger-badged-title">
                            <span className="reserve-messenger-title-text">AI 도우미{!preview && ` · ${index + 1}`}</span>
                        </strong>
                        <time dateTime={time.toISOString()}>{time.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
                    </span>
                    {preview && <span className="reserve-messenger-row-preview">{question}</span>}
                </span>
            </button>;
        })}
    </section>;
}

AiThreadRows.propTypes = {
    access: PropTypes.object.isRequired, onOpen: PropTypes.func.isRequired, exclusive: PropTypes.bool,
};
