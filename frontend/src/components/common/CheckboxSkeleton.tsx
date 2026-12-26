import PropTypes from 'prop-types';
import { theme } from 'antd';
import Bone from './Bone';
import SkeletonText from './SkeletonText';

export default function CheckboxSkeleton({ label }: { label?: string }) {
    const { token } = theme.useToken();
    const box = <Bone width={token.controlInteractiveSize} height={token.controlInteractiveSize} borderRadius={token.borderRadiusSM}
        style={{ boxSizing: 'border-box', borderWidth: token.lineWidth, borderStyle: token.lineType,
            borderColor: token.colorBorder, backgroundColor: token.colorBgContainer }} />;
    if (!label) return box;
    return <div aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', fontSize: token.fontSize, lineHeight: token.lineHeight }}>
        {box}<span style={{ paddingInline: token.paddingXS }}><SkeletonText>{label}</SkeletonText></span>
    </div>;
}
CheckboxSkeleton.propTypes = { label: PropTypes.string };
