import PropTypes from 'prop-types';
import { CustomerServiceOutlined, ShopOutlined, UserOutlined } from '../common/icons';
import { getMessengerImageUrl, MESSENGER_BRAND_AVATAR, MESSENGER_DARK_BRAND_AVATAR } from './messengerImages';
import Avatar from '../common/Avatar';
import useTheme from '../../hooks/useTheme';
import { storeCoverUrl } from '../../utils/storeImages';

const avatarStyle = { width: '100%', height: '100%', backgroundColor: 'transparent', color: 'inherit', fontSize: 'inherit' };

type AvatarVariant = 'brand' | 'store' | 'person';
type AvatarImageProps = { src: string | null; variant: AvatarVariant; brandImage: string };
type MessengerAvatarProps = { imageSrc?: string | null; className?: string; variant?: AvatarVariant };

function AvatarImage({ src, variant, brandImage }: AvatarImageProps) {
    const display = variant === 'store' ? storeCoverUrl(src, 'compact') : src;
    let fallback;
    if (variant === 'store') fallback = display === src ? <ShopOutlined /> :
        <Avatar src={src} size={40} style={avatarStyle} draggable={false}
            referrerPolicy="no-referrer" resolveSource={getMessengerImageUrl} fallback={<ShopOutlined />} />;
    else if (variant === 'person') fallback = <UserOutlined />;
    else if (src === brandImage) fallback = <CustomerServiceOutlined />;
    else fallback = <Avatar src={brandImage} size={40} style={avatarStyle} draggable={false}
        referrerPolicy="no-referrer" resolveSource={getMessengerImageUrl} fallback={<CustomerServiceOutlined />} />;
    return <Avatar src={display} size={40} style={avatarStyle} draggable={false}
        referrerPolicy="no-referrer" resolveSource={getMessengerImageUrl} fallback={fallback} />;
}
AvatarImage.propTypes = { src: PropTypes.string, variant: PropTypes.oneOf(['brand', 'store', 'person']).isRequired,
    brandImage: PropTypes.string.isRequired };

export default function MessengerAvatar({ imageSrc = null, className = '', variant = 'brand' }: MessengerAvatarProps) {
    const { resolvedTheme } = useTheme();
    const brandImage = resolvedTheme === 'dark' ? MESSENGER_DARK_BRAND_AVATAR : MESSENGER_BRAND_AVATAR;
    const source = getMessengerImageUrl(imageSrc, variant === 'brand' ? brandImage : null);
    const modifier = variant === 'brand' ? '' : ` reserve-messenger-avatar--${variant}`;
    return <span className={`reserve-messenger-avatar${modifier} ${className}`.trim()} aria-hidden="true">
        <AvatarImage key={source} src={source} variant={variant} brandImage={brandImage} />
    </span>;
}
MessengerAvatar.propTypes = { imageSrc: PropTypes.string, className: PropTypes.string, variant: PropTypes.oneOf(['brand', 'store', 'person']) };
