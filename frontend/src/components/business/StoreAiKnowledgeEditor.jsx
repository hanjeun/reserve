import { useState } from 'react';
import PropTypes from 'prop-types';
import { Switch } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { Button, DataState, FormField, FormInput, FormTextArea } from '../common';
import { DeleteOutlined, PlusOutlined } from '../common/icons';
import useFormErrors from '../../hooks/useFormErrors';
import useWorkspaceDraftGuard from '../../hooks/useWorkspaceDraftGuard';
import useMessage from '../../hooks/useMessage';
import { chatService } from '../../services';

const MAX_ITEMS = 10;
const normalize = items => items.map(({ question, answer }) => ({ question: question.trim().replace(/\s+/g, ' '), answer: answer.trim() }));

export default function StoreAiKnowledgeEditor({ storeId, knowledge, onSaved }) {
    const [draft, setDraft] = useState(null);
    const { errors, validate, clearError, resetErrors } = useFormErrors();
    const { message } = useMessage();
    const savedItems = knowledge.items;
    const items = draft?.items ?? savedItems.map((item, index) => ({ ...item, id: `saved-${index}` }));
    const dirty = draft != null && JSON.stringify(normalize(items)) !== JSON.stringify(normalize(savedItems));
    const revert = () => { setDraft(null); resetErrors(); };
    const updateItems = change => setDraft(previous => ({
        revision: previous?.revision ?? knowledge.revision,
        items: change(previous?.items ?? items),
    }));

    const save = useMutation({ mutationFn: body => chatService.saveStoreAiKnowledge(storeId, body), retry: false,
        onSuccess: data => {
            onSaved(data);
            revert();
            message.success('답변 자료를 저장했어요.');
        },
    });
    const autoReply = useMutation({ mutationFn: enabled => chatService.setStoreAutoReply(storeId, enabled), retry: false,
        onSuccess: data => { onSaved(data); message.success(data.autoReplyEnabled ? '고객 자동 답변을 켰어요.' : '고객 자동 답변을 껐어요.'); },
    });
    useWorkspaceDraftGuard({ dirty, busy: save.isPending || autoReply.isPending, onDiscard: revert });
    const submit = event => {
        event.preventDefault();
        if (!dirty || save.isPending || autoReply.isPending) return;
        const pairs = normalize(items);
        const valid = validate(next => {
            const seen = new Set();
            pairs.forEach(({ question, answer }, index) => {
                const { id } = items[index];
                const key = question.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
                if (!key) next[`question-${id}`] = '질문을 입력해주세요.';
                else if (seen.has(key)) next[`question-${id}`] = '같은 질문이 이미 있어요.';
                if (!answer) next[`answer-${id}`] = '답변을 입력해주세요.';
                seen.add(key);
            });
        });
        if (valid) save.mutate({ revision: draft?.revision ?? knowledge.revision, items: pairs });
    };
    const changeField = (id, field, value) => {
        updateItems(rows => rows.map(row => row.id === id ? { ...row, [field]: value } : row));
        clearError(`${field}-${id}`);
        if (save.isError) save.reset();
    };
    const add = () => {
        const item = { id: crypto.randomUUID(), question: '', answer: '' };
        updateItems(rows => rows.length < MAX_ITEMS ? [...rows, item] : rows);
    };
    const remove = id => { updateItems(rows => rows.filter(row => row.id !== id)); resetErrors(); };

    return <form className="reserve-chat-intro-settings" aria-label="답변 자료" onSubmit={submit}>
        <section className="reserve-chat-intro-card">
            <div className="reserve-chat-intro-card-head">
                <div className="reserve-chat-intro-title-row">
                    <h3>답변 자료 <span className="reserve-chat-intro-count">{items.length} / {MAX_ITEMS}</span></h3>
                    <Button variant="ghost-sm-primary" size="sm" icon={<PlusOutlined />} onClick={add}
                        disabled={items.length >= MAX_ITEMS || save.isPending}>질문 추가</Button>
                </div>
                <p>주차나 영업시간처럼 손님에게 안내할 질문과 답변을 적어 주세요.</p>
            </div>
            {typeof knowledge.autoReplyEnabled === 'boolean' && <div className="reserve-chat-intro-title-row">
                <div className="reserve-chat-intro-card-head">
                    <strong>고객 자동 답변</strong>
                    <p>저장한 자료에서 답을 찾으면 손님에게 보내요.</p>
                </div>
                <Switch aria-label="고객 자동 답변" size="small" checked={knowledge.autoReplyEnabled}
                    loading={autoReply.isPending} disabled={save.isPending} onChange={enabled => autoReply.mutate(enabled)} />
            </div>}
            {autoReply.isError && <p className="reserve-chat-intro-error" role="alert">{autoReply.error.message || '고객 자동 답변 설정을 저장하지 못했어요.'}</p>}
            {items.length === 0 && <DataState state="empty" kind="message" title="아직 등록한 답변 자료가 없어요." />}
            {items.length > 0 && <ol className="reserve-chat-intro-items sentry-block">
                {items.map((item, index) => <li key={item.id} className="reserve-chat-intro-item">
                    <div className="reserve-chat-intro-item-head">
                        <span className="reserve-chat-intro-item-index">질문 {index + 1}</span>
                        <Button variant="ghost" icon={<DeleteOutlined aria-hidden="true" />} aria-label={`질문 ${index + 1} 삭제`}
                            disabled={save.isPending} onClick={() => remove(item.id)} />
                    </div>
                    <FormField label="질문" error={errors[`question-${item.id}`]}>
                        <FormInput value={item.question} maxLength={40} showCount aria-label={`질문 ${index + 1}`}
                            onChange={event => changeField(item.id, 'question', event.target.value)} disabled={save.isPending} />
                    </FormField>
                    <FormField label="답변" error={errors[`answer-${item.id}`]}>
                        <FormTextArea value={item.answer} maxLength={300} showCount rows={3} aria-label={`답변 ${index + 1}`}
                            onChange={event => changeField(item.id, 'answer', event.target.value)} disabled={save.isPending} />
                    </FormField>
                </li>)}
            </ol>}
        </section>
        {save.isError && <p className="reserve-chat-intro-error" role="alert">{save.error.message || '답변 자료를 저장하지 못했어요.'}</p>}
        <div className="reserve-chat-intro-actions">
            <span className="reserve-chat-intro-dirty" aria-live="polite">{dirty ? '저장하지 않은 변경이 있어요' : ''}</span>
            <Button variant="outline" size="sm" onClick={() => { revert(); save.reset(); }} disabled={!dirty || save.isPending}>되돌리기</Button>
            <Button variant="primary" size="sm" htmlType="submit" loading={save.isPending} disabled={!dirty || autoReply.isPending}>저장하기</Button>
        </div>
    </form>;
}

StoreAiKnowledgeEditor.propTypes = {
    storeId: PropTypes.number.isRequired,
    knowledge: PropTypes.shape({ revision: PropTypes.string.isRequired, items: PropTypes.array.isRequired, autoReplyEnabled: PropTypes.bool }).isRequired,
    onSaved: PropTypes.func.isRequired,
};
