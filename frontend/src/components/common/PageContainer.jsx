

import React from 'react';
import PropTypes from 'prop-types';
import { colors, maxWidth as maxWidthTokens, heights } from '../../styles/tokens';

/** @param {import('react').HTMLAttributes<HTMLDivElement> & { size?: 'sm' | 'md' | 'lg' | 'xl', paddingTop?: string,
 *   paddingBottom?: string, paddingX?: string, center?: boolean, backgroundColor?: string }} props */
const PageContainer = ({
    size = 'md',
    paddingTop = '40px',
    paddingBottom = '80px',
    paddingX = '24px',
    center = false,
    backgroundColor = colors.background.default,
    children,
    style = {},
    className = '',
    ...rest
}) => {
    // size별 maxWidth 매핑
    const sizeMap = {
        sm: maxWidthTokens.sm,   // 420px - 폼 페이지
        md: maxWidthTokens.md,   // 700px - 상세 페이지
        lg: maxWidthTokens.lg,   // 1000px - 관리 페이지
        xl: maxWidthTokens.xl,   // 1200px - 목록 페이지
    };

    const containerStyle = {
        // 좌우 여백을 100% 너비에 포함해 모바일 넘침과 축소를 방지한다.
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: sizeMap[size] || sizeMap.md,
        margin: '0 auto',
        padding: `${paddingTop} ${paddingX} ${paddingBottom}`,
        backgroundColor,
        textAlign: center ? 'center' : 'left',
        // 모바일 주소창이 접혀도 최소 높이가 늘어나지 않도록 svh를 사용한다.
        minHeight: `calc(100svh - ${heights.header})`,
        ...style,
    };

    // reserve-page-container: 359px 이하에서만 좌우 패딩을 줄이는 CSS 훅(index.css).
    // 인라인 스타일로는 미디어쿼리를 걸 수 없어 클래스로 뺐다.
    return (
        <div
            {...rest}
            className={['reserve-page-container', className].filter(Boolean).join(' ')}
            style={containerStyle}
        >
            {children}
        </div>
    );
};

PageContainer.propTypes = {
    size: PropTypes.oneOf(['sm', 'md', 'lg', 'xl']),
    paddingTop: PropTypes.string,
    paddingBottom: PropTypes.string,
    paddingX: PropTypes.string,
    center: PropTypes.bool,
    backgroundColor: PropTypes.string,
    children: PropTypes.node,
    style: PropTypes.object,
    className: PropTypes.string,
};

export default PageContainer;
