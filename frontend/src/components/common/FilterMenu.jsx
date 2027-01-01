import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Dropdown } from 'antd';
import Tooltip from './Tooltip';
import { CheckOutlined, DownOutlined } from './icons';
import { SpinIndicator } from './Loading';
import { renderRollingChoiceLabel } from './rollingChoiceLabel';
import useReducedMotion from '../../hooks/useReducedMotion';
import useDropdownFocus from '../../hooks/useDropdownFocus';
import { getInputModality } from '../../hooks/inputModality';
import { useGlassPreview } from './glassPreviewContext';

/** 입력 없는 목록 조작 메뉴. 모바일 키보드와 Select 내부 입력의 포커스 링을 만들지 않는다. */
export default function FilterMenu({ value, options, onChange, appearance = 'plain', placement, icon, disabled = false, loading = false, className, ...rest }) {
    const [open, setOpen] = useState(false);
    const reducedMotion = useReducedMotion();
    const glass = useGlassPreview();
    const triggerRef = useRef(null);
    // 선택 항목에 둔 초점을 드롭다운이 뒤늦게 목록으로 옮기지 않도록 해요.
    const menuFocus = useDropdownFocus({ manualFocus: true });
    const popupRef = useRef(null);
    const selected = options.find(option => option.value === value);

    useEffect(() => {
        if (!open) return undefined;
        const frame = requestAnimationFrame(() => {
            const list = popupRef.current?.querySelector('.reserve-filter-menu-options');
            if (!list) return;
            const active = list.querySelector('.ant-dropdown-menu-item-selected');
            const overflow = active ? active.offsetTop + active.offsetHeight - list.clientHeight : 0;
            list.scrollTop = overflow > 0 ? overflow + 4 : 0;
            if (getInputModality() !== 'keyboard') return;
            const available = '[role="menuitemradio"]:not([aria-disabled="true"])';
            (active?.matches(available) ? active : list.querySelector(available))?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [open]);

    const closeWithFocus = () => {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
    };
    const dismissOnKey = event => {
        if (!open || (event.key !== 'Escape' && event.key !== 'Tab')) return;
        // Tab은 트리거를 기준으로 브라우저의 기본 이동 순서를 따라요.
        if (event.key === 'Escape') event.preventDefault();
        event.stopPropagation();
        closeWithFocus();
    };

    const iconContent = loading ? <span aria-hidden="true"><SpinIndicator /></span> : icon;
    const trigger = <button
        {...rest}
        ref={triggerRef}
        type="button"
        className={['reserve-filter-menu', 'reserve-filter-menu--' + appearance, appearance === 'icon' && 'reserve-icon-tool', className].filter(Boolean).join(' ')}
        disabled={disabled}
        data-filter-active={appearance === 'icon' && Boolean(value) || undefined}
        aria-haspopup="menu"
        aria-expanded={open && !disabled}
        aria-busy={loading || undefined}
        onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setOpen(true);
            } else dismissOnKey(event);
        }}
    >
        {appearance === 'icon' ? iconContent : <span className="reserve-filter-menu-surface">
            {icon}
            <span className="reserve-filter-menu-label">{renderRollingChoiceLabel({ value, label: selected?.triggerLabel ?? selected?.label ?? '선택' }, { options })}</span>
            {loading ? <span aria-hidden="true"><SpinIndicator /></span> : <DownOutlined className="reserve-filter-menu-chevron" aria-hidden="true" />}
        </span>}
    </button>;

    return (
        <Dropdown
            trigger={['click']}
            transitionName={reducedMotion ? '' : undefined}
            placement={placement ?? (appearance === 'chip' ? 'bottomLeft' : 'bottomRight')}
            {...menuFocus}
            open={open && !disabled}
            disabled={disabled}
            onOpenChange={nextOpen => setOpen(nextOpen)}
            popupRender={menu => <div ref={popupRef}>{glass?.renderSelectMenu?.(menu) ?? menu}</div>}
            menu={{
                className: 'reserve-filter-menu-options',
                selectable: true,
                selectedKeys: [String(value)],
                items: options.map(option => ({
                    key: String(option.value),
                    disabled: option.disabled,
                    role: 'menuitemradio',
                    'aria-checked': option.value === value,
                    label: (
                        <span className="reserve-filter-menu-option">
                            <span>{option.label}</span>
                            {option.value === value && <CheckOutlined aria-hidden="true" />}
                        </span>
                    ),
                })),
                onClick: ({ key, domEvent }) => {
                    // Enter의 기본 클릭이 포커스를 돌려준 버튼을 다시 열 수 있다.
                    if (domEvent.key === 'Enter') {
                        domEvent.preventDefault();
                        domEvent.stopPropagation();
                    }
                    const option = options.find(item => String(item.value) === key);
                    closeWithFocus();
                    if (option && option.value !== value) onChange(option.value);
                },
                onKeyDown: dismissOnKey,
            }}
        >
            {appearance === 'icon' ? <Tooltip title={rest['aria-label'] || selected?.label || '필터'} disabled={open}>{trigger}</Tooltip> : trigger}
        </Dropdown>
    );
}

FilterMenu.propTypes = {
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired, label: PropTypes.node.isRequired, triggerLabel: PropTypes.node, disabled: PropTypes.bool })).isRequired,
    onChange: PropTypes.func.isRequired,
    appearance: PropTypes.oneOf(['chip', 'plain', 'icon']),
    placement: PropTypes.oneOf(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']),
    icon: PropTypes.node,
    disabled: PropTypes.bool,
    loading: PropTypes.bool,
    className: PropTypes.string,
};
