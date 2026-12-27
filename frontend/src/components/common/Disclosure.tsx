import { useId, useState } from 'react';
import PropTypes from 'prop-types';
import { colors, fontSize, fontWeight } from '../../styles/tokens';
import CollapsibleContent from './CollapsibleContent';
import { RightOutlined } from './icons';

const divider = { marginTop: 12, borderTop: `1px solid ${colors.border.light}`, paddingTop: 10 };
const summary = {
    cursor: 'pointer', color: colors.text.secondary, fontSize: fontSize.sm, fontWeight: fontWeight.semibold,
};

export default function Disclosure({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
    const id = useId();
    const [open, setOpen] = useState(false);
    return <div style={divider}>
        <button type="button" className="reserve-disclosure-summary" style={summary} aria-expanded={open}
            aria-controls={id} onClick={() => setOpen(value => !value)}>
            <RightOutlined className="reserve-disclosure-chevron" aria-hidden="true" />
            {label}
        </button>
        <CollapsibleContent id={id} open={open} bodyClassName="reserve-disclosure-body">
            {children}
        </CollapsibleContent>
    </div>;
}

Disclosure.propTypes = { label: PropTypes.node.isRequired, children: PropTypes.node.isRequired };
