import { useId, useState } from 'react';
import PropTypes from 'prop-types';
import { useMutation } from '@tanstack/react-query';
import api from '../../api/axios';
import IconTool from './IconTool';
import { SparkleOutlined } from './icons';
import TextLink from './TextLink';
import UnderlinedTextButton from './UnderlinedTextButton';

const topicLabel = {
    ADVERTISING: '광고 문의', REGISTRATION: '등록 문의', RESERVATION: '예약 문의',
    REPORT: '신고 문의', ACCOUNT: '계정 문의', BILLING: '결제·환불 문의', GENERAL: '기타 문의',
};
const nextStepText = {
    STAFF_REVIEW: '담당자가 문의 내용과 근거를 확인해 주세요.',
    OWN_LOOKUP: '문의한 분의 본인 예약인지 확인한 뒤 상태를 조회해 주세요.',
    CLARIFY: '답변에 필요한 정보를 한 가지 확인해 주세요.',
    DECLINE_LOOKUP: '다른 회원의 예약 정보는 제공할 수 없다고 안내해 주세요.',
};

/** @param {{ path: string, messageId?: number, canInsert: boolean, onInsert: (answer: string) => void }} props */
export default function SupportReplyDraft({ path, messageId, canInsert, onInsert }) {
    const panelId = useId();
    const [open, setOpen] = useState(false);
    const draft = useMutation({ mutationFn: () => api.get(path), retry: false });
    const result = draft.data;
    const current = messageId == null || messageId === result?.messageId;
    const answer = current ? result?.answer : null;
    const nextStep = current ? result?.nextStep : null;

    const toggle = () => {
        if (!open) draft.mutate();
        setOpen(!open);
    };
    const insert = () => {
        if (!answer || !canInsert) return;
        onInsert(answer);
        setOpen(false);
    };

    let status = '';
    if (draft.isPending) status = '답변 출처를 확인하고 있어요.';
    else if (draft.isError) status = '답변 초안을 불러오지 못했어요.';
    else if (!answer) {
        const topic = topicLabel[nextStep?.topic];
        const guidance = nextStepText[nextStep?.action];
        status = topic && guidance ? `${topic}예요. ${guidance}` : '직접 확인이 필요한 문의예요.';
    }

    return <div className="reserve-support-draft">
        <IconTool label="답변 초안" icon={<SparkleOutlined aria-hidden="true" />} onClick={toggle}
            expanded={open} controls={panelId} loading={draft.isPending} />
        <div id={panelId} className="reserve-support-draft-panel" hidden={!open}>
            {status ? <p role="status">{status}</p> : <div className="reserve-support-draft-preview">
                <p>{answer}</p>
                <div className="reserve-support-draft-actions">
                    <TextLink href={result.sourceUrl} target="_blank" rel="noopener noreferrer">{result.sourceTitle}</TextLink>
                    <UnderlinedTextButton disabled={!canInsert} onClick={insert}>초안 넣기</UnderlinedTextButton>
                </div>
            </div>}
        </div>
    </div>;
}

SupportReplyDraft.propTypes = {
    path: PropTypes.string.isRequired,
    messageId: PropTypes.number,
    canInsert: PropTypes.bool.isRequired,
    onInsert: PropTypes.func.isRequired,
};
