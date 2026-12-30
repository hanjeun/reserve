/**
 * 여러 줄의 선택지에서 키보드 이동과 선택 렌즈를 공유해요. 짧은 필터만 내용 너비로 배치해요.
 */
import React from 'react';
import PropTypes from 'prop-types';
import useRadioGroupNavigation from '../../hooks/useRadioGroupNavigation';
import useSegmentedLens from '../../hooks/useSegmentedLens';
import { segmentedClassName } from './segmentedStyle';

/**
 * @template {string | number} T
 * @param {{
 *   options: readonly { value: T, label: React.ReactNode, disabled?: boolean }[],
 *   value?: T, onChange: (value: T) => void, columns?: number | 'auto', gap?: number, disabled?: boolean,
 *   id?: string, className?: string, 'aria-label'?: string, 'aria-labelledby'?: string
 * }} props
 */
const SegmentedGrid = ({ options, value, onChange, columns = 4, gap = 4, disabled = false, id, className = '', 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy }) => {
    const radioProps = useRadioGroupNavigation({ options, value, onChange, disabled });
    const { groupRef, lensRef } = useSegmentedLens(value);
    const groupClass = segmentedClassName('reserve-segmented--grid', className);
    return (
    <div
        ref={groupRef}
        id={id}
        className={groupClass}
        style={{
            ...(columns === 'auto' ? { display: 'flex', flexWrap: 'wrap' }
                : { display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }),
            gap,
            width: '100%',
        }}
        role="radiogroup"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-disabled={disabled || undefined}
    >
        <span ref={lensRef} className="reserve-glass-choice-lens" aria-hidden="true" />
        {options.map((opt, index) => {
            const active = opt.value === value;
            return (
                <button
                    key={opt.value}
                    {...radioProps(index)}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled || opt.disabled}
                    onClick={() => onChange(opt.value)}
                    // 짧은 라벨도 충분한 터치 영역을 갖도록 그리드용 여백을 사용한다.
                    className={`reserve-segmented-btn reserve-segmented-btn--wrap${active ? ' reserve-segmented-btn--active' : ''}`}
                >
                    {opt.label}
                </button>
            );
        })}
    </div>
    );
};

SegmentedGrid.propTypes = {
    options: PropTypes.arrayOf(PropTypes.shape({
        value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
        label: PropTypes.node.isRequired,
        disabled: PropTypes.bool,
    })).isRequired,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    onChange: PropTypes.func.isRequired,
    columns: PropTypes.oneOfType([PropTypes.number, PropTypes.oneOf(['auto'])]),
    gap: PropTypes.number,
    disabled: PropTypes.bool,
    id: PropTypes.string,
    className: PropTypes.string,
    'aria-label': PropTypes.string,
    'aria-labelledby': PropTypes.string,
};

export default SegmentedGrid;
