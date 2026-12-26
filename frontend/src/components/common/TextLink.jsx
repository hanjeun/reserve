import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';

/* 푸터의 텍스트 링크 상태를 공유한다. */
/** @param {import('react').AnchorHTMLAttributes<HTMLAnchorElement> & { to?: import('react-router').To, state?: unknown, tone?: 'neutral' | 'accent' }} props */
export default function TextLink({ to, href, tone = 'neutral', className = '', children, ...props }) {
    const Component = to == null ? 'a' : Link;
    const destination = to == null ? { href } : { to };
    return <Component {...props} {...destination} data-tone={tone === 'accent' ? tone : undefined}
        className={`reserve-text-link ${className}`.trim()}>
        {children}
    </Component>;
}

TextLink.propTypes = {
    to: PropTypes.oneOfType([PropTypes.string, PropTypes.object]),
    href: PropTypes.string,
    tone: PropTypes.oneOf(['neutral', 'accent']),
    className: PropTypes.string,
    children: PropTypes.node.isRequired,
};
