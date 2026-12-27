import PropTypes from 'prop-types';
import { CheckCircleOutlined, SafetyCertificateOutlined, SparkleOutlined } from './icons';

export default function IdentityBadges({ badges, verifiedStore = false }: { badges?: { administrator?: boolean, verifiedBusiness?: boolean, pro?: boolean } | null, verifiedStore?: boolean }) {
    const administrator = badges?.administrator === true;
    if (verifiedStore && !administrator) return <span className="reserve-identity-badges" role="img" aria-label="인증 사업자가 운영하는 가게" title="인증 사업자가 운영하는 가게">
        <span className="reserve-store-verified"><CheckCircleOutlined aria-hidden="true" /></span>
    </span>;
    if (!badges?.verifiedBusiness && !badges?.administrator && !badges?.pro) return null;
    return <span className="reserve-identity-badges">
        {administrator && <span className="reserve-identity-admin" role="img" aria-label="시스템 관리자" title="시스템 관리자">
            <SafetyCertificateOutlined aria-hidden="true" />
        </span>}
        {!administrator && badges.verifiedBusiness && <span className="reserve-identity-verified" role="img" aria-label="인증 사업자" title="인증 사업자">
            <CheckCircleOutlined aria-hidden="true" />
        </span>}
        {badges.pro && <span className="reserve-identity-pro" role="img" aria-label="프로" title="프로">
            <SparkleOutlined aria-hidden="true" />
        </span>}
    </span>;
}

IdentityBadges.propTypes = { badges: PropTypes.object, verifiedStore: PropTypes.bool };
