import PropTypes from 'prop-types';
import { Typography } from 'antd';
import { colors, fontWeight, radius } from '../../styles/tokens';

type StoreActionPanelProps = {
    title: React.ReactNode;
    isPC?: boolean;
    children?: React.ReactNode;
    sectionRef?: React.Ref<HTMLDivElement>;
    className?: string;
};

export default function StoreActionPanel({ title, isPC = false, children, sectionRef, className = '' }: StoreActionPanelProps) {
    return <div ref={sectionRef} className={['reserve-store-action-panel', className].filter(Boolean).join(' ')} style={isPC ? panelStyle : undefined}>
        <Typography.Title level={3} style={{ marginTop: 0, marginBottom: 20, fontWeight: fontWeight.bold }}>
            {title}
        </Typography.Title>
        {children}
    </div>;
}

StoreActionPanel.propTypes = {
    title: PropTypes.node.isRequired,
    isPC: PropTypes.bool,
    children: PropTypes.node,
    sectionRef: PropTypes.shape({ current: PropTypes.any }),
    className: PropTypes.string,
};

const panelStyle = {
    background: colors.background.paper,
    borderRadius: radius.xl,
    border: `1px solid ${colors.border.light}`,
    padding: '28px 24px',
    boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
};
