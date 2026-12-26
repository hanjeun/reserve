import ResponsiveModal from '../../frontend/src/components/common/ResponsiveModal';
import PreviewMap from './PreviewMap';
import { PREVIEW_PRIMARY_STORE } from './transport';

export default function PreviewRegionSheet({ open, onClose }) {
    return <ResponsiveModal title="가게 지도" open={open} onCancel={onClose} footer={null} centered mobileSize="content">
        <PreviewMap storeName={PREVIEW_PRIMARY_STORE.name} />
    </ResponsiveModal>;
}
