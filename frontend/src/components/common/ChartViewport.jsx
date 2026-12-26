import { useCallback, useContext, useState } from 'react';
import PropTypes from 'prop-types';
import { ResponsiveContainer } from 'recharts';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';

// 카드의 고정 높이는 유지하고, 숨겨진 탭의 0×0 크기는 차트에 전달하지 않아요.
export default function ChartViewport({ children }) {
    const active = useContext(WorkspaceActivityContext);
    const [size, setSize] = useState(null);
    const observe = useCallback(node => {
        if (!node) return;
        if (!active) {
            setSize(null);
            return;
        }
        const view = node.ownerDocument.defaultView;
        let connected = true;
        const measure = () => {
            if (!connected) return;
            const width = node.clientWidth;
            const height = node.clientHeight;
            setSize(previous => {
                if (width <= 0 || height <= 0) return null;
                return previous?.width === width && previous.height === height ? previous : { width, height };
            });
        };
        const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(measure) : null;
        observer?.observe(node);
        if (!observer) view.addEventListener('resize', measure);
        measure();
        return () => {
            connected = false;
            observer?.disconnect();
            if (!observer) view.removeEventListener('resize', measure);
        };
    }, [active]);

    return <div ref={observe} className="reserve-chart-viewport" style={{ width: '100%', height: '100%', contain: 'size' }}>
        {active && size && <ResponsiveContainer width={size.width} height={size.height}>{children}</ResponsiveContainer>}
    </div>;
}
ChartViewport.propTypes = { children: PropTypes.element.isRequired };
