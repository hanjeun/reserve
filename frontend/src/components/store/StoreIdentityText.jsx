import React from 'react';
import PropTypes from 'prop-types';
import AdMark from '../advertisement/AdMark';
import IdentityBadges from '../common/IdentityBadges';
import { EnvironmentOutlined } from '../common/icons';

const StoreIdentityText = ({ category, isAdvertised = false, nearby = false, verifiedBusiness = false }) => (
    <span className="reserve-store-identity-text">
        <span className="reserve-store-identity-category">
            <span className="reserve-store-category-label">{category || '기타'}</span><IdentityBadges verifiedStore={verifiedBusiness} />
        </span>
        {isAdvertised && <AdMark />}
        {nearby && <span className="reserve-store-nearby-icon" role="img" aria-label="우리동네" title="우리동네">
            <EnvironmentOutlined aria-hidden="true" />
        </span>}
    </span>
);

StoreIdentityText.propTypes = {
    category: PropTypes.string,
    isAdvertised: PropTypes.bool,
    nearby: PropTypes.bool,
    verifiedBusiness: PropTypes.bool,
};

export default StoreIdentityText;
