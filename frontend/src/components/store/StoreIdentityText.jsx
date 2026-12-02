import React from 'react';
import PropTypes from 'prop-types';
import { EnvironmentOutlined } from '../common/icons';
import AdMark from '../advertisement/AdMark';

const StoreIdentityText = ({ category, isAdvertised = false, nearby = false }) => (
    <span className="reserve-store-identity-text">
        <span className="reserve-store-identity-category">{category || '기타'}</span>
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
};

export default StoreIdentityText;
