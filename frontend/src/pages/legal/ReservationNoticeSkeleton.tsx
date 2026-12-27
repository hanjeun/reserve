import Bone from '../../components/common/Bone';

export default function ReservationNoticeSkeleton() {
    return <div aria-hidden="true">
        {['conditions', 'sharing'].map(section => <div key={section} style={{ marginBottom: 32 }}>
            <div style={{ height: 28, display: 'flex', alignItems: 'center', marginBottom: 12 }}>
                <Bone width={180} height={18} />
            </div>
            {[92, 100, 68].map(width => <div key={width} style={{ height: 27, display: 'flex', alignItems: 'center' }}>
                <Bone width={width + '%'} height={14} />
            </div>)}
        </div>)}
    </div>;
}
