/*
 * 이동 카드는 내부의 실제 Link를 사용하고 추가 카드는 실행 버튼으로 구분한다.
 */

import React, { useCallback, useState } from 'react';
import PropTypes from 'prop-types';
import { Card as AntCard } from 'antd';
import { colors, fontSize, fontWeight } from '../../styles/tokens';
import { getThumbnailUrl } from '../../utils';
import LoadingImage from './LoadingImage';

/** @param {import('react').HTMLAttributes<HTMLDivElement> & { hoverable?: boolean, actions?: import('react').ReactNode[] }} props */
const Card = ({
    hoverable = false,
    actions,
    children,
    style,
    onClick,
    onKeyDown,
    role,
    tabIndex,
    className,
    ...rest
}) => {
    // hover 그림자는 전역 CSS에서 처리해 인라인 우선순위로 덮지 않아요.
    const cardStyle = {
        borderRadius: 0,
        overflow: 'hidden',
        border: `1px solid ${colors.border.light}`,
        ...style,
    };
    const isInteractive = typeof onClick === 'function';
    const cardClassName = [
        'reserve-card',
        isInteractive ? 'reserve-card--interactive' : '',
        className,
    ].filter(Boolean).join(' ');

    const handleKeyDown = (event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || !isInteractive) return;

        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick(event);
        }
    };

    return (
        <>
            <AntCard
                {...rest}
                hoverable={hoverable}
                style={cardStyle}
                styles={{ body: { padding: 0 } }}
                actions={actions}
                onClick={onClick}
                onKeyDown={handleKeyDown}
                role={role ?? (isInteractive ? 'button' : undefined)}
                tabIndex={tabIndex ?? (isInteractive ? 0 : undefined)}
                className={cardClassName}
            >
                {children}
            </AntCard>
            {/*
             * 전역 카드 정책은 공통 CSS에 두며 인라인 그림자로 호버 규칙을 덮지 않는다.
             */}
        </>
    );
};

// 사진 오류는 공통 대체 이미지로 한 번 교체한다.

const handleCoverError = (event, fallbackSrc) => {
    const image = event.currentTarget;
    const placeholder = getThumbnailUrl();
    if (image.src === placeholder) return;
    const original = fallbackSrc && new URL(fallbackSrc, window.location.href).href;
    image.src = original && image.src !== original ? original : placeholder;
};

/** @param {{ src?: string, alt?: string, width?: number, height?: number, aspectRatio?: number,
 *   imageClassName?: string, referrerPolicy?: import('react').HTMLAttributeReferrerPolicy, fallbackSrc?: string }} props */
Card.Cover = function CardCover({ src, alt, width, height, aspectRatio, imageClassName, referrerPolicy, fallbackSrc }) {
    const [natural, setNatural] = useState(null);
    const readRatio = useCallback(image => {
        if (aspectRatio || !image?.complete || !image.naturalWidth || !image.naturalHeight) return;
        const ratio = image.naturalWidth / image.naturalHeight;
        setNatural(previous => previous && previous.src === src && previous.ratio === ratio ? previous : { src, ratio });
    }, [aspectRatio, src]);
    const estimated = width > 0 && height > 0 ? width / height : 1;
    const ratio = aspectRatio ?? (natural && natural.src === src ? natural.ratio : estimated);

    // 지연 로딩 전에도 래퍼가 높이를 정하고, 로딩 뒤에는 원본 비율을 사용할 수 있다.
    return <div style={{ overflow: 'hidden', lineHeight: 0, margin: 0, aspectRatio: ratio }}>
        <LoadingImage
            ref={readRatio}
            alt={alt}
            src={src}
            loading="lazy"
            decoding="async"
            referrerPolicy={referrerPolicy}
            width={width}
            height={height}
            onLoad={event => readRatio(event.currentTarget)}
            onError={event => handleCoverError(event, fallbackSrc)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.3s', display: 'block' }}
            className={['reserve-card-image', imageClassName].filter(Boolean).join(' ')}
        />
    </div>;
};

/**
 * 카드 바디
 */
/** @param {{ children?: import('react').ReactNode, style?: import('react').CSSProperties }} props */
Card.Body = ({ children, style }) => {
    return (
        <div style={{ padding: '20px', ...style }}>
            {children}
        </div>
    );
};

/*
 * 추가 카드는 같은 목록 카드의 모서리 규칙을 따른다.
 */
Card.Add = ({ children, onClick, minHeight = '350px' }) => {
    const addCardStyle = {
        height: '100%',
        minHeight,
        borderRadius: 0,
        border: `2px dashed ${colors.border.light}`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        backgroundColor: colors.background.subtle,
        color: colors.text.tertiary,
        transition: 'all 0.2s',
    };

    return (
        <button
            type="button"
            style={addCardStyle}
            onClick={onClick}
            className="reserve-card-add"
        >
            <span aria-hidden="true" style={{ fontSize: '40px', marginBottom: '10px' }}>+</span>
            <span style={{ fontSize: fontSize.lg, fontWeight: fontWeight.semibold }}>
                {children}
            </span>
        </button>
    );
};

Card.propTypes = {
    hoverable: PropTypes.bool,
    actions: PropTypes.array,
    children: PropTypes.node,
    style: PropTypes.object,
    onClick: PropTypes.func,
    onKeyDown: PropTypes.func,
    role: PropTypes.string,
    tabIndex: PropTypes.number,
    className: PropTypes.string,
};

Card.Cover.propTypes = {
    src: PropTypes.string,
    alt: PropTypes.string,
    width: PropTypes.number,
    height: PropTypes.number,
    aspectRatio: PropTypes.number,
    imageClassName: PropTypes.string,
    referrerPolicy: PropTypes.string,
    fallbackSrc: PropTypes.string,
};

Card.Body.propTypes = {
    children: PropTypes.node,
    style: PropTypes.object,
};

Card.Add.propTypes = {
    children: PropTypes.node,
    onClick: PropTypes.func,
    minHeight: PropTypes.string,
};

export default Card;
