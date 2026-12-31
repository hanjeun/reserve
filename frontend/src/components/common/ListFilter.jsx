import { useRef, useState } from 'react';
import PropTypes from 'prop-types';
import IconTool from './IconTool';
import { FilterOutlined } from './icons';
import { SpinIndicator } from './Loading';
import ResponsiveModal from './ResponsiveModal';
import ModalActions from './ModalActions';
import UnderlinedTextButton from './UnderlinedTextButton';
import SegmentedGrid from './SegmentedGrid';
import { onFilterSelect } from './filterSelection';

function columnsFor(options) {
    const length = options.reduce((max, option) => Math.max(max, typeof option.label === 'string' ? option.label.length : 12), 0);
    if (length <= 9 && options.length <= 12) return 'auto';
    if (length > 11) return 1;
    return Math.min(2, Math.max(1, options.length));
}

function selection(select, index, draft) {
    const { options = [], value, defaultValue = options[0]?.value } = select;
    const title = select.ariaLabel ?? select.placeholder ?? '목록 필터';
    const key = select.key ?? select.ariaLabel ?? select.placeholder ?? index;
    const enabled = candidate => !select.disabled && !select.loading
        && options.some(option => option.value === candidate && !option.disabled);
    // 목록이 갱신돼 사라진 선택지는 적용할 수 없고, 손대지 않은 조건은 최신 값을 따라가요.
    const selected = Object.hasOwn(draft, key) && enabled(draft[key]) ? draft[key] : value;
    return { ...select, options, title, key, selected, defaultValue, canReset: enabled(defaultValue) };
}

/** 필터는 적용하는 순간에만 목록의 조회 조건과 페이지를 함께 바꿔요. */
export default function ListFilter({ label = '목록 필터', selects, onApply, disabled = false }) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState({});
    const opener = useRef(null);
    const fields = selects.map((select, index) => selection(select, index, draft));
    const changed = fields.filter(field => field.selected !== field.value);
    const active = fields.filter(field => field.value !== field.defaultValue && field.value != null);
    const busy = fields.some(field => field.loading);
    const blocked = disabled || fields.every(field => field.disabled);
    const describe = fields.map(field => {
        const choice = field.options.find(option => option.value === field.value);
        return typeof choice?.label === 'string' ? field.title + ' ' + choice.label : '';
    }).filter(Boolean).join(', ');
    const show = event => {
        opener.current = event.currentTarget;
        setDraft({});
        setOpen(true);
    };
    const close = () => setOpen(false);
    const reset = () => setDraft(Object.fromEntries(fields.filter(field => field.canReset)
        .map(field => [field.key, field.defaultValue])));
    const apply = () => {
        if (blocked || !open) return;
        close();
        if (!changed.length) return;
        if (onApply) {
            const values = groups => Object.fromEntries(groups.map(field => [field.key, field.selected]));
            onApply(values(changed), values(fields));
        } else changed.forEach(field => field.onChange?.(field.selected));
    };
    const afterOpenChange = visible => {
        if (!visible && opener.current?.isConnected && document.activeElement === document.body) {
            opener.current.focus({ preventScroll: true });
        }
    };
    if (fields.length === 0) return null;
    return <>
        <IconTool label={label} description={describe || undefined} expanded={open} active={active.length > 0}
            disabled={blocked} busy={busy} onClick={show} icon={<>
                {busy ? <span className="reserve-icon-tool-loading" aria-hidden="true"><SpinIndicator /></span>
                    : <FilterOutlined aria-hidden="true" />}
                {active.length > 0 && <span className="reserve-list-filter-count" aria-hidden="true">{active.length}</span>}
            </>} />
        <ResponsiveModal open={open} title="필터" centered width={480} destroyOnHidden keepPageLayout
            rootClassName="reserve-list-filter" onCancel={close} afterOpenChange={afterOpenChange}
            footer={<div className="reserve-list-filter-footer">
                <UnderlinedTextButton onClick={reset} disabled={blocked || !fields.some(field => field.canReset && field.selected !== field.defaultValue)}>
                    초기화
                </UnderlinedTextButton>
                <ModalActions onCancel={close} onConfirm={apply} confirmText="적용" disabled={blocked} />
            </div>}>
            {fields.map(field => <section key={field.key} className="reserve-list-filter-group" aria-busy={field.loading || undefined}>
                <h3>{field.icon}{field.title}{field.loading && <SpinIndicator />}</h3>
                <SegmentedGrid aria-label={field.title} options={field.options} value={field.selected}
                    disabled={disabled || field.disabled || field.loading} columns={field.fitContent ? 'auto' : columnsFor(field.options)} gap={8}
                    className={field.fitContent ? 'reserve-list-filter-fit' : undefined}
                    onChange={onFilterSelect(field.selected, field.canReset ? field.defaultValue : field.selected,
                        next => setDraft(previous => ({ ...previous, [field.key]: next })))} />
                {field.extra}
            </section>)}
        </ResponsiveModal>
    </>;
}

ListFilter.propTypes = {
    label: PropTypes.string, disabled: PropTypes.bool, onApply: PropTypes.func,
    selects: PropTypes.arrayOf(PropTypes.shape({
        key: PropTypes.string, ariaLabel: PropTypes.string, placeholder: PropTypes.string, value: PropTypes.any,
        defaultValue: PropTypes.any, options: PropTypes.array.isRequired, onChange: PropTypes.func,
        icon: PropTypes.node, extra: PropTypes.node, disabled: PropTypes.bool, loading: PropTypes.bool, fitContent: PropTypes.bool,
    })).isRequired,
};
