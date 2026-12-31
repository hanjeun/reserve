import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AiAvatar from './AiAvatar';
import { DataState } from '../common';
import { useChatFlag } from '../../hooks/useChatPreferences';
import { readAiThreads } from '../../utils/localAiHistory';
import { activeAiThreads, clearAiThread, listenForAiClears } from '../../store/localAiConversation';
import useAuthStore from '../../store/useAuthStore';
import ConversationRowActions from './ConversationRowActions';
import ConversationListSkeleton from './ConversationListSkeleton';

export default function AiThreadRows({ access, onOpen, exclusive = false }) {
    const { memberId, sessionRevision } = access;
    const [preview] = useChatFlag('preview');
    const client = useQueryClient();
    const queryKey = ['local-ai-threads', memberId, sessionRevision];
    const query = useQuery({
        queryKey,
        queryFn: () => readAiThreads(memberId), retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: true,
    });
    useEffect(() => listenForAiClears(memberId, () => {
        void client.invalidateQueries({ queryKey: ['local-ai-threads', memberId, sessionRevision] });
        void client.invalidateQueries({ queryKey: ['local-ai-history-exists', memberId, sessionRevision] });
    }), [client, memberId, sessionRevision]);
    const remove = async (row, leave) => {
        const { threadId, createdAt } = row;
        const current = () => {
            const auth = useAuthStore.getState();
            return auth.user?.id === memberId && auth.sessionRevision === sessionRevision && !auth.isLoggingOut;
        };
        if (!current() || !await clearAiThread(memberId, row, leave) || !current()) return;
        await client.cancelQueries({ queryKey, exact: true });
        if (!current()) return;
        client.setQueryData(queryKey, (previous = []) => {
            const rest = previous.filter(row => row.threadId !== threadId);
            return leave ? rest : [...rest, { threadId, createdAt }];
        });
        void client.invalidateQueries({ queryKey: ['local-ai-history-exists', memberId, sessionRevision] });
        void client.invalidateQueries({ queryKey, exact: true });
    };
    const rows = new Map((query.data ?? []).map(row => [row.threadId, row]));
    for (const row of activeAiThreads(memberId, !query.isSuccess)) {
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
        {sorted.map((row, index) => {
            const { threadId, question, createdAt } = row;
            const time = new Date(createdAt);
            return <ConversationRowActions key={threadId} title={`AI 도우미 ${index + 1}`} clearDisabled={question == null}
                onClear={() => remove(row, false)} onLeave={() => remove(row, true)}>
                <button type="button" className="reserve-messenger-row" data-ai-thread={threadId} onClick={() => onOpen(threadId)}>
                    <AiAvatar />
                    <span className="reserve-messenger-row-copy">
                        <span className="reserve-messenger-row-line">
                            <strong className="reserve-messenger-badged-title">
                                <span className="reserve-messenger-title-text">AI 도우미{!preview && ` · ${index + 1}`}</span>
                            </strong>
                            <time dateTime={time.toISOString()}>{time.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
                        </span>
                        {preview && <span className="reserve-messenger-row-preview">{question ?? '대화 내용이 없어요.'}</span>}
                    </span>
                </button>
            </ConversationRowActions>;
        })}
    </section>;
}

AiThreadRows.propTypes = {
    access: PropTypes.object.isRequired, onOpen: PropTypes.func.isRequired, exclusive: PropTypes.bool,
};
