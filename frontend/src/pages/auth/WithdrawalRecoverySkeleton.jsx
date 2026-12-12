import Bone from '../../components/common/Bone';
import { field, heights, radius } from '../../styles/tokens';

export default function WithdrawalRecoverySkeleton() {
    return <div style={{ display: 'grid', gap: 24 }} aria-hidden="true">
        <div style={{ display: 'grid', gap: 10 }}>
            <Bone height={15} />
            <Bone width="70%" height={15} />
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
            <Bone width={126} height={16} />
            <Bone height={field.height} borderRadius={field.radius} />
            <Bone height={heights.buttonLg} borderRadius={radius.xl} />
        </div>
        <Bone width={110} height={22} />
    </div>;
}
