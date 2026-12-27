import PropTypes from 'prop-types';
import { SERVICE_DOMAIN_IMAGES } from '../../constants/discovery';
import LoadingImage from './LoadingImage';

export default function ServiceDomainIcon({ domain, size = 56 }: { domain: string; size?: number }) {
    const image = SERVICE_DOMAIN_IMAGES[domain as keyof typeof SERVICE_DOMAIN_IMAGES];
    if (!image) return null;
    return <LoadingImage className="reserve-service-domain-icon" src={image.src as string}
        sizes={`${size}px`} alt="" width={size} height={size} draggable={false} decoding="async"
        style={{ width: size, height: size, objectFit: 'contain', display: 'block' }} />;
}
ServiceDomainIcon.propTypes = { domain: PropTypes.string.isRequired, size: PropTypes.number };
