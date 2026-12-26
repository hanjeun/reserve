import AssistantMark from './AssistantMark';
import { CalendarOutlined, ReadOutlined, ShopOutlined } from '../common/icons';

const starterQuestions = [
    ['예약금 없는 가게', '예약금 없는 가게 알려줘', ShopOutlined],
    ['내 예약 확인', '내 예약 보여줘', CalendarOutlined],
] as const;
const localQuestions = import.meta.env.DEV
    ? [...starterQuestions, ['얼음이 뜨는 이유', '얼음이 물에 뜨는 이유를 한 문장으로 설명해 줘.', ReadOutlined]] as const
    : starterQuestions;

type Props = { local: boolean; disabled: boolean; onChoose: (question: string) => void };

export default function AssistantWelcome({ local, disabled, onChoose }: Props) {
    return <div className="reserve-messenger-ai-welcome">
        <AssistantMark className="reserve-ai-welcome-mark" />
        <strong>무엇을 도와드릴까요?</strong>
        <div className="reserve-search-keywords" role="group" aria-label="추천 질문">
            {(local ? localQuestions : starterQuestions).map(([label, question, Icon]) =>
                <button type="button" key={label} disabled={disabled} onClick={() => onChoose(question)}>
                    <Icon aria-hidden="true" />{label}
                </button>)}
        </div>
    </div>;
}
