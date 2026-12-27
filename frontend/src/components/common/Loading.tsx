import React from 'react';
import PropTypes from 'prop-types';
import { colors } from '../../styles/tokens';

/**
 * ArcSpinner는 공용 SVG 호 스피너이고 SpinIndicator는 AntD Spin용 currentColor 인디케이터다.
 * Loading은 페이지·섹션의 중앙 배치를 담당한다.
 * 회전·호 길이 키프레임은 전역 CSS에서 공유한다.
 */

// SVG 뷰박스 50x50, r=20 → 둘레 ≈ 126. 아래 dash 값은 이 둘레(126)를 기준으로 잡았다.
const VIEWBOX = 50;
const R = 20;

/**
 * 재사용 호(arc) 스피너.
 * @param size         px 숫자 또는 '1em' 같은 CSS 길이 문자열
 * @param stroke       뷰박스(50) 좌표계 기준 선 굵기
 * @param color        호(진행) 색
 * @param track        트랙(배경 원) 색
 * @param trackOpacity 트랙 불투명도 (currentColor 트랙을 옅게 쓸 때)
 */
export const ArcSpinner = ({
  size = 36,
  stroke = 4,
  color = colors.primary.main,
  track = colors.gray[100],
  trackOpacity = 1,
}: { size?: number | string; stroke?: number; color?: string; track?: string; trackOpacity?: number }) => (
  <svg
    className="reserve-arc-spinner"
    viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}
    width={size}
    height={size}
    role="img"
    aria-label="로딩 중"
    style={{
      display: 'block',
      flexShrink: 0,
      transformOrigin: 'center',
      transformBox: 'fill-box',
      animation: 'reserve-spin 2s linear infinite',
    }}
  >
    <circle
      cx={VIEWBOX / 2}
      cy={VIEWBOX / 2}
      r={R}
      fill="none"
      stroke={track}
      strokeOpacity={trackOpacity}
      strokeWidth={stroke}
    />
    <circle
      cx={VIEWBOX / 2}
      cy={VIEWBOX / 2}
      r={R}
      fill="none"
      stroke={color}
      strokeWidth={stroke}
      strokeLinecap="round"
      style={{ strokeDasharray: '32 126', animation: 'reserve-arc-dash 1.5s ease-in-out infinite' }}
    />
  </svg>
);

ArcSpinner.propTypes = {
  size: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  stroke: PropTypes.number,
  color: PropTypes.string,
  track: PropTypes.string,
  trackOpacity: PropTypes.number,
};

/**
 * AntD <Spin>(및 Table loading)의 기본 인디케이터(점 4개)를 대체하는 호 스피너.
 * 1em + currentColor 기반이라 붙는 위치의 크기/색을 그대로 따라간다.
 */
export const SpinIndicator = () => (
  <ArcSpinner size="1em" stroke={5} color="currentColor" track="currentColor" trackOpacity={0.25} />
);

const Loading = ({
  fullPage  = false,
  size      = 36,
  thickness = 3,
  color     = colors.primary.main,
  minHeight = '240px',
}: { fullPage?: boolean; size?: number; thickness?: number; color?: string; minHeight?: string | number }) => {
  // px 굵기를 뷰박스(50) 좌표계 굵기로 환산 — 어느 size에서도 굵기 비율이 일정하게 유지된다.
  const strokeVB = (thickness * VIEWBOX) / size;
  const ring = <ArcSpinner size={size} stroke={strokeVB} color={color} track={colors.gray[100]} />;

  if (fullPage) {
    return (
      <div
        style={{
          position:        'fixed',
          inset:           0,
          display:         'flex',
          justifyContent:  'center',
          alignItems:      'center',
          backgroundColor: colors.background.default,
          zIndex:          9999,
        }}
      >
        {ring}
      </div>
    );
  }

  return (
    <div
      style={{
        display:        'flex',
        justifyContent: 'center',
        alignItems:     'center',
        minHeight,
        width:          '100%',
      }}
    >
      {ring}
    </div>
  );
};

Loading.propTypes = {
  fullPage: PropTypes.bool,
  size: PropTypes.number,
  thickness: PropTypes.number,
  color: PropTypes.string,
  minHeight: PropTypes.string,
};

export default Loading;
