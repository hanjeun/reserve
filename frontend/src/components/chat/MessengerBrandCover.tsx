import { useState } from 'react';
import PropTypes from 'prop-types';
import { getMessengerImageUrl, MESSENGER_COVER_IMAGE, MESSENGER_DARK_COVER_IMAGE } from './messengerImages';
import LoadingImage from '../common/LoadingImage';
import useTheme from '../../hooks/useTheme';

function CoverImage({ src }: { src: string }) {
    const [failed, setFailed] = useState(false);
    return failed ? null : <LoadingImage className="reserve-messenger-cover-image" src={src} alt=""
        draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
CoverImage.propTypes = { src: PropTypes.string.isRequired };

export default function MessengerBrandCover({ imageSrc, headingLevel = 2 }: { imageSrc?: string; headingLevel?: 1 | 2 }) {
    const { resolvedTheme } = useTheme();
    const fallback = resolvedTheme === 'dark' ? MESSENGER_DARK_COVER_IMAGE : MESSENGER_COVER_IMAGE;
    const Heading = `h${headingLevel}` as const;
    const source = getMessengerImageUrl(imageSrc, fallback);
    return <header className="reserve-messenger-brand-cover">
        <CoverImage key={source} src={source} />
        <Heading id="reserve-messenger-home-title" className="reserve-messenger-sr-only">메시지</Heading>
    </header>;
}
MessengerBrandCover.propTypes = { imageSrc: PropTypes.string, headingLevel: PropTypes.oneOf([1, 2]) };
