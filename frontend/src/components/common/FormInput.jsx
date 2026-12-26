

import React from 'react';
import PropTypes from 'prop-types';
import { Input, InputNumber } from 'antd';
import { SpinIndicator } from './Loading';
import { useGlassPreview } from './glassPreviewContext';
import { colors, field, radius, heights, fontSize } from '../../styles/tokens';

const useNativeEditing = import.meta.env.VITE_RESERVE_GLASS_PREVIEW ? React.useState : () => [false];

/**
 * @param {({ type?: 'text' | 'email' | 'password' } & import('antd').InputProps
 *   | { type: 'number' } & import('antd').InputNumberProps<number>) & { glassPreview?: boolean }} props
 */
const FormInput = ({
    type = 'text',
    placeholder,
    disabled = false,
    suffix,
    prefix,
    maxLength,
    showCount = false,
    id,
    style,
    glassPreview = false,
    ...rest
}) => {
    const GlassInput = useGlassPreview()?.Input;
    const [editingNative, setEditingNative] = useNativeEditing(false);
    const previewText = import.meta.env.VITE_RESERVE_GLASS_PREVIEW && glassPreview && type === 'text' && !prefix && !suffix && !showCount;
    if (previewText && GlassInput && !editingNative) {
        const { onChange, ...inputProps } = rest;
        // 폼에는 처리 시점의 DOM 값 대신 SDK가 전달한 새 값을 넘긴다.
        return <GlassInput {...inputProps} onValueChange={onChange} id={id} placeholder={placeholder} disabled={disabled} maxLength={maxLength}
            size="lg" clearable={false} tint={0} className="w-full reserve-glass-beta-control reserve-glass-beta-input" style={style} />;
    }

    const baseStyle = {
        borderRadius: radius.lg,
        height: heights.input,
        backgroundColor: disabled ? field.bgDisabled : field.bg,
        paddingLeft: 12,
        paddingRight: 12,
        fontSize: fontSize.lg,  // 입력 텍스트·placeholder 크기 고정(16px) — 호출부 size prop과 무관하게 항상 동일
        // showCount일 때 AntD가 카운터를 wrapper 밖으로 절대위치로 붙여서 표시하므로, 바로 다음 요소(모달 footer 등)를
        // 침범하지 않도록 FormTextArea와 동일하게 여유 공간을 미리 확보해둠
        marginBottom: showCount ? 22 : 0,
        ...style,
    };

    // 비밀번호 타입
    if (type === 'password') {
        return (
            <Input.Password
                id={id}
                className="reserve-form-field"
                placeholder={placeholder}
                disabled={disabled}
                variant="filled"
                style={baseStyle}
                maxLength={maxLength}
                showCount={showCount}
                {...rest}
            />
        );
    }

    if (type === 'number') {
        return (
            <InputNumber
                id={id}
                className="reserve-form-field"
                placeholder={placeholder}
                disabled={disabled}
                variant="filled"
                style={{ ...baseStyle, width: '100%' }}
                suffix={suffix}
                prefix={prefix}
                {...rest}
            />
        );
    }

    return (
        <Input
            id={id}
            className="reserve-form-field"
            type={type}
            placeholder={placeholder}
            disabled={disabled}
            variant="filled"
            style={baseStyle}
            suffix={suffix}
            prefix={prefix}
            maxLength={maxLength}
            showCount={showCount}
            {...rest}
            {...(previewText && {
                // 글래스가 늦게 준비돼도 조합 중인 한글과 커서는 포커스를 떠날 때까지 같은 입력에 둔다.
                onFocus: event => { setEditingNative(true); rest.onFocus?.(event); },
                onBlur: event => { setEditingNative(false); rest.onBlur?.(event); },
            })}
        />
    );
};

FormInput.WithButton = ({
    placeholder,
    disabled = false,
    buttonText,
    buttonLoading = false,
    buttonDisabled = false,
    buttonStyle,
    onButtonClick,
    verified = false,
    style,
    value,
    onChange,
    id,
    className,
    buttonAriaLabel,
    buttonWidthLabel,
    ...rest
}) => {
    const inputStyle = {
        borderRadius: `${radius.lg} 0 0 ${radius.lg}`,
        height: heights.input,
        backgroundColor: disabled || verified ? field.bgDisabled : field.bg,
        flex: 1,
        ...style,
    };

    let buttonBackground = colors.primary.solid;
    if (verified) buttonBackground = colors.success.solid;
    else if (buttonDisabled) buttonBackground = colors.gray[200];

    const btnStyle = {
        borderRadius: `0 ${radius.lg} ${radius.lg} 0`,
        height: heights.input,
        fontWeight: 700,
        padding: '0 20px',
        border: 'none',
        backgroundColor: buttonBackground,
        color: verified ? colors.success.foreground : buttonDisabled ? colors.text.secondary : colors.primary.foreground,
        fontSize: '14px',
        ...buttonStyle,
    };
    const buttonLabel = buttonAriaLabel
        ?? (typeof buttonText === 'string' ? buttonText : undefined);

    return (
        <div className="reserve-form-field-with-button" style={{ display: 'flex', gap: 0 }}>
            <Input
                id={id}
                className={['reserve-form-field', className].filter(Boolean).join(' ')}
                placeholder={placeholder}
                disabled={disabled || verified}
                variant="filled"
                style={inputStyle}
                value={value}
                onChange={onChange}
                {...rest}
            />
            <button
                type="button"
                onClick={onButtonClick}
                disabled={buttonDisabled || buttonLoading || verified}
                className="reserve-form-field-button"
                data-width-label={buttonWidthLabel}
                aria-label={buttonLabel}
                aria-busy={buttonLoading || undefined}
                style={btnStyle}
            >
                <span className={buttonLoading ? 'reserve-btn__loading-label' : undefined}>{buttonText}</span>
                {buttonLoading && <span className="reserve-btn__center-spinner" aria-hidden="true"><SpinIndicator /></span>}
            </button>
        </div>
    );
};

FormInput.propTypes = {
    type: PropTypes.oneOf(['text', 'password', 'number', 'email']),
    placeholder: PropTypes.string,
    disabled: PropTypes.bool,
    suffix: PropTypes.node,
    prefix: PropTypes.node,
    maxLength: PropTypes.number,
    showCount: PropTypes.bool,
    id: PropTypes.string,
    style: PropTypes.object,
    glassPreview: PropTypes.bool,
};

FormInput.WithButton.propTypes = {
    placeholder: PropTypes.string,
    disabled: PropTypes.bool,
    buttonText: PropTypes.node,
    buttonLoading: PropTypes.bool,
    buttonDisabled: PropTypes.bool,
    buttonStyle: PropTypes.object,
    onButtonClick: PropTypes.func,
    verified: PropTypes.bool,
    style: PropTypes.object,
    value: PropTypes.string,
    onChange: PropTypes.func,
    id: PropTypes.string,
    className: PropTypes.string,
    buttonAriaLabel: PropTypes.string,
    buttonWidthLabel: PropTypes.string,
};

export default FormInput;
