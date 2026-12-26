import PropTypes from 'prop-types';
import Bone from '../common/Bone';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';

export function StoreAiWorkspaceSkeleton() {
    return <output className="reserve-chat-intro-editor reserve-store-ai-workspace"
        aria-label="답변 자료를 불러오는 중" aria-busy="true">
        <div className="reserve-chat-intro-switch" aria-hidden="true"><Bone height={40} borderRadius={12} /></div>
        <div className="reserve-chat-intro-settings" aria-hidden="true"><Bone height={200} borderRadius={16} /></div>
        <div className="reserve-chat-intro-preview" aria-hidden="true"><Bone height={32} width={160} />
            <div className="reserve-chat-intro-device"><Bone height="100%" borderRadius={20} /></div></div>
    </output>;
}

export default function BusinessAiSupportSkeleton({ showStore = true }: { showStore?: boolean }) {
    return <div className="reserve-chat-intro-tab">
        <FilterToolbarSkeleton selectorMode="menu"
            selects={showStore ? [{ key: 'store', value: '', options: [], width: 200 }] : []} />
        <StoreAiWorkspaceSkeleton />
    </div>;
}
BusinessAiSupportSkeleton.propTypes = { showStore: PropTypes.bool };
