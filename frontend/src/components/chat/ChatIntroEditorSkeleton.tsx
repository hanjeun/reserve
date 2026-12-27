import PropTypes from 'prop-types';
import { Bone } from '../common';

const CARD_HEIGHTS = [
    ['profile', 132],
    ['notice', 150],
    ['greeting', 230],
    ['faq', 210],
];

/**
 * 채팅 관리 로딩 스켈레톤 — 편집기와 같은 배치(왼쪽 카드 4장 · 오른쪽 대화창)라 불러온 뒤 자리가 안 바뀐다.
 * 사업자 패널·관리자 패널이 같이 쓴다. 모바일은 편집기처럼 미리보기 자리를 숨긴다.
 */
export default function ChatIntroEditorSkeleton({ announcement = false }: { announcement?: boolean }) {
    // 로딩 영역은 <output>(암묵 role=status)이다. display 는 .reserve-chat-intro-editor 가 grid 로 정한다.
    return (
        <output className={announcement ? 'reserve-admin-announcement-layout' : 'reserve-chat-intro-editor'} aria-label="채팅 설정을 불러오는 중" aria-busy="true">
            {!announcement && <div className="reserve-chat-intro-switch" aria-hidden="true"><Bone height={40} borderRadius={12} /></div>}
            <div className={announcement ? 'reserve-admin-announcement' : 'reserve-chat-intro-settings'} aria-hidden="true">
                {announcement ? <Bone height={220} borderRadius={16} /> : CARD_HEIGHTS.map(([key, height]) => <Bone key={key} height={height} borderRadius={16} />)}
            </div>
            <div className="reserve-chat-intro-preview" aria-hidden="true">
                <div className="reserve-chat-intro-title-row"><Bone width={160} height={44} />
                    <Bone width={44} height={44} borderRadius={10} /></div>
                <Bone height={600} borderRadius={20} />
            </div>
        </output>
    );
}

ChatIntroEditorSkeleton.propTypes = { announcement: PropTypes.bool };
