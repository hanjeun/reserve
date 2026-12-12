import PropTypes from 'prop-types';
import { Navigate, useLocation } from 'react-router-dom';

export default function LegacyActivityRedirect({ legacyFavorites = false }) {
    const { search, hash, state } = useLocation();
    const params = new URLSearchParams(search);
    if (legacyFavorites) params.set('tab', 'favorites');
    return <Navigate to={{ pathname: '/profile', search: params.size ? `?${params}` : '', hash }} state={state} replace />;
}

LegacyActivityRedirect.propTypes = { legacyFavorites: PropTypes.bool };
