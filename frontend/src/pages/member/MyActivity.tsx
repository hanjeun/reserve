import PropTypes from 'prop-types';
import { Navigate, useLocation } from 'react-router-dom';
import { normalizeListQueryParams } from '../../utils/listQueryParams';

export default function LegacyActivityRedirect({ legacyFavorites = false }: { legacyFavorites?: boolean }) {
    const { search, hash, state } = useLocation();
    const previous = new URLSearchParams(search);
    if (legacyFavorites) previous.set('tab', 'favorites');
    const params = normalizeListQueryParams('/profile', previous);
    return <Navigate to={{ pathname: '/profile', search: params.size ? `?${params}` : '', hash }} state={state} replace />;
}

LegacyActivityRedirect.propTypes = { legacyFavorites: PropTypes.bool };
