import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useMutation } from '@tanstack/react-query';
import { ChatIntroPreviewFrame } from '../chat/ChatIntroPreview';
import ChatComposer from '../chat/ChatComposer';
import IconTool from '../common/IconTool';
import TextLink from '../common/TextLink';
import { ReloadOutlined } from '../common/icons';
import { chatService } from '../../services';

const MAX_TURNS = 10;

export default function StoreAiConversationPreview({ store, revision }) {
    const [question, setQuestion] = useState('');
    const [thread, setThread] = useState(null);
    const body = useRef(null);
    const preview = useMutation({ mutationFn: ({ text }) => chatService.previewStoreFaq(store.id, text), retry: false,
        onSuccess: (reply, { text, revision: sentRevision, id }) => {
            setQuestion(current => current.trim() === text ? '' : current);
            setThread(previous => ({ revision: sentRevision, turns: [
                ...(previous?.revision === sentRevision ? previous.turns : []).slice(1 - MAX_TURNS), { id, question: text, reply },
            ] }));
        },
    });
    const activeThread = thread?.revision === revision ? thread : null;
    const pending = preview.isPending && preview.variables?.revision === revision;
    const error = preview.isError && preview.variables?.revision === revision ? preview.error : null;
    useLayoutEffect(() => {
        if (body.current) body.current.scrollTop = body.current.scrollHeight;
    }, [activeThread, pending]);

    const send = () => {
        if (!question.trim() || preview.isPending) return;
        preview.mutate({ text: question.trim(), revision, id: crypto.randomUUID() });
    };
    const restart = () => {
        setThread(null);
        setQuestion('');
        preview.reset();
    };
    const composer = <div className="reserve-messenger-composer-wrap">
        {error && <p className="reserve-chat-intro-error" role="alert">{error.message || '답변을 불러오지 못했어요. 다시 시도해주세요.'}</p>}
        <ChatComposer value={question} onChange={setQuestion} onSend={send} sending={preview.isPending}
            maxLength={240} placeholder="손님이 물어볼 질문을 입력해 보세요" inputLabel="미리 볼 질문" sendText="답변 미리보기" />
    </div>;
    return <section className="reserve-chat-intro-preview" aria-label="AI 대화 미리보기">
        <div className="reserve-chat-intro-preview-head">
            <div className="reserve-chat-intro-title-row">
                <strong>AI 대화 미리보기</strong>
                <IconTool label="대화 미리보기 초기화" icon={<ReloadOutlined aria-hidden="true" />} onClick={restart}
                    disabled={preview.isPending || (!activeThread && !question)} />
            </div>
            <p>저장한 답변 자료와 이 가게의 공개 안내에서 답을 찾아요.</p>
            <TextLink to={`/business?tab=chat-intro&chatIntroStore=${store.id}`}>가게 FAQ 관리</TextLink>
        </div>
        <ChatIntroPreviewFrame name={store.name} imageSrc={store.mainImageUrl || undefined} bodyRef={body} composer={composer}>
            <div role="log" aria-label="미리보기 대화" className="reserve-chat-intro-answers sentry-block">
                {activeThread?.turns.map(turn => <div key={turn.id} className="reserve-chat-intro-exchange">
                    <p className="reserve-chat-intro-question">{turn.question}</p>
                    {!turn.reply?.answer && <p className="reserve-chat-intro-note">사장님이 직접 확인할 문의예요.</p>}
                    {turn.reply?.answer && <div className="reserve-chat-intro-answer">
                        <span className="reserve-chat-intro-auto-label">AI 답변</span>
                        <p>{turn.reply.answer}</p>
                        {turn.reply.sourceUrl ? <TextLink to={turn.reply.sourceUrl}>답변 출처 보기</TextLink>
                            : <small className="reserve-chat-intro-note">{turn.reply.question}</small>}
                    </div>}
                </div>)}
                {pending && <div className="reserve-chat-intro-exchange">
                    <p className="reserve-chat-intro-question">{preview.variables.text}</p>
                    <p className="reserve-chat-intro-note" role="status">답변 자료를 찾고 있어요.</p>
                </div>}
            </div>
        </ChatIntroPreviewFrame>
    </section>;
}

StoreAiConversationPreview.propTypes = {
    store: PropTypes.shape({ id: PropTypes.number.isRequired, name: PropTypes.string.isRequired, mainImageUrl: PropTypes.string }).isRequired,
    revision: PropTypes.string.isRequired,
};
