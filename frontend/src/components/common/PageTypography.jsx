import PropTypes from 'prop-types';
import SkeletonText from './SkeletonText';

// 첫 골격에서는 편집·복사 기능이 딸린 Typography 대신 본문과 같은 태그와 공통 스타일을 사용해요.
export function PageTitle({ className = '', level = 2, children, loading = false, ...props }) {
    const Heading = [1, 2, 3, 4, 5].includes(level) ? `h${level}` : 'h2';
    return <Heading {...props} className={['ant-typography reserve-page-title', className].filter(Boolean).join(' ')}>
        <SkeletonText loading={loading}>{children}</SkeletonText>
    </Heading>;
}

export function PageDescription({ className = '', children, loading = false, ...props }) {
    return <div {...props} className={['ant-typography reserve-page-description', className].filter(Boolean).join(' ')}>
        <SkeletonText loading={loading}>{children}</SkeletonText>
    </div>;
}

export function SkeletonPageTitle({ children, ...props }) {
    return <PageTitle {...props} loading>{children}</PageTitle>;
}
export function SkeletonPageDescription({ children, ...props }) {
    return <PageDescription {...props} loading>{children}</PageDescription>;
}

PageTitle.propTypes = {
    className: PropTypes.string,
    level: PropTypes.oneOf([1, 2, 3, 4, 5]),
    children: PropTypes.node,
    loading: PropTypes.bool,
};
PageDescription.propTypes = { className: PropTypes.string, children: PropTypes.node, loading: PropTypes.bool };
SkeletonPageTitle.propTypes = { children: PropTypes.node };
SkeletonPageDescription.propTypes = { children: PropTypes.node };
