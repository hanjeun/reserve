import PropTypes from 'prop-types';
import { CloseOutlined, MoreOutlined } from '../common/icons';
import ChatComposer from './ChatComposer';
import ChatIntro from './ChatIntro';
import MessengerAvatar from './MessengerAvatar';
import { SUPPORT_DISPLAY_NAME } from '../../constants/chatIntro';

/*
 * 실제 메신저 클래스로 미리보기를 구성하고 입력창은 inert로 실행을 막는다.
 */
const noop = () => {};

type IntroIdentity = { kind?: 'store' | 'support'; name?: string; imageSrc?: string };
type FrameProps = React.PropsWithChildren<IntroIdentity & {
    avatar?: React.ReactNode;
    bodyRef?: React.Ref<HTMLDivElement>;
    composer?: React.ReactNode;
    mockControls?: boolean;
}>;

export function ChatIntroPreviewFrame({ kind = 'store', name, imageSrc, avatar, bodyRef, children, composer, mockControls = false }: FrameProps) {
    const isStore = kind === 'store';
    const displayName = name || (isStore ? '가게' : SUPPORT_DISPLAY_NAME);

    return (
        <div className="reserve-chat-intro-device">
            <div className="reserve-messenger-thread reserve-chat-intro-device-thread">
                <div className="reserve-messenger-thread-heading reserve-chat-intro-device-heading">
                    {avatar ?? <MessengerAvatar variant={isStore ? 'store' : 'brand'} imageSrc={imageSrc || undefined}
                        className="reserve-messenger-thread-avatar" />}
                    <span className="reserve-messenger-thread-copy">
                        <strong>{displayName}</strong>
                        {isStore && <span>가게에 문의</span>}
                    </span>
                    {mockControls && <span className="reserve-chat-intro-device-icons" aria-hidden="true">
                        {isStore && <MoreOutlined />}
                        <CloseOutlined />
                    </span>}
                </div>
                <div ref={bodyRef} className={'reserve-messenger-thread-body reserve-chat-intro-device-body'
                    + (isStore ? '' : ' reserve-messenger-thread-body--support')}>
                    {children}
                </div>
                {composer}
            </div>
        </div>
    );
}

ChatIntroPreviewFrame.propTypes = {
    kind: PropTypes.oneOf(['store', 'support']),
    name: PropTypes.string,
    imageSrc: PropTypes.string,
    avatar: PropTypes.node,
    bodyRef: PropTypes.shape({ current: PropTypes.any }),
    children: PropTypes.node,
    composer: PropTypes.node,
    mockControls: PropTypes.bool,
};

type IntroPreviewProps = IntroIdentity & {
    userName?: string;
    notice?: string;
    greeting?: string;
    items?: { question: string; answer: string }[];
};

export default function ChatIntroPreview({ kind = 'store', name, imageSrc, userName, notice, greeting, items = [] }: IntroPreviewProps) {
    const displayName = name || (kind === 'store' ? '가게' : SUPPORT_DISPLAY_NAME);
    const composer = <div className="reserve-messenger-composer-wrap" aria-hidden="true" inert>
        <ChatComposer value="" onChange={noop} onSend={noop} onFileChange={noop} imageEnabled />
    </div>;
    return <ChatIntroPreviewFrame kind={kind} name={name} imageSrc={imageSrc} composer={composer} mockControls>
        <ChatIntro preview variant={kind} userName={userName} displayName={displayName}
            notice={notice || undefined} greeting={greeting || undefined} items={items} />
    </ChatIntroPreviewFrame>;
}

ChatIntroPreview.propTypes = {
    kind: PropTypes.oneOf(['store', 'support']),
    name: PropTypes.string,
    imageSrc: PropTypes.string,
    userName: PropTypes.string,
    notice: PropTypes.string,
    greeting: PropTypes.string,
    items: PropTypes.arrayOf(PropTypes.shape({ question: PropTypes.string, answer: PropTypes.string })),
};
