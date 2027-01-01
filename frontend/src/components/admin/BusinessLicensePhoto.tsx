import { useContext, useEffect, useRef, useState } from 'react';
import { Spin } from 'antd';
import api from '../../api/axios';
import { API_ENDPOINTS } from '../../constants/api';
import useAuthStore from '../../store/useAuthStore';
import useImagePreview from '../../hooks/useImagePreview';
import useMessage from '../../hooks/useMessage';
import { thumbnailSize } from '../../utils/imageDimensions';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import Bone from '../common/Bone';
import ListPhoto from '../common/ListPhoto';
import { PictureOutlined } from '../common/icons';

async function readPhoto(id: number, thumbnail: boolean, signal: AbortSignal) {
    const blob = await api.get<unknown>(API_ENDPOINTS.BUSINESS.ADMIN_LICENSE(id), { responseType: 'blob', params: { thumbnail }, signal });
    signal.throwIfAborted();
    if (!(blob instanceof Blob) || !blob.size || !/^image\/(jpeg|png|gif|webp)$/.test(blob.type)) {
        throw new Error('사업자등록증을 불러오지 못했어요.');
    }
    return URL.createObjectURL(blob);
}

function LicensePreview({ id }: { id: number }) {
    const { message } = useMessage();
    const { handlePreview, previewNode } = useImagePreview({ showImageLoading: true });
    const [thumbnail, setThumbnail] = useState<string | null>();
    const [size, setSize] = useState(() => thumbnailSize());
    const [loading, setLoading] = useState(false);
    const pending = useRef<AbortController | null>(null);
    const original = useRef<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        let small: string | null = null;
        readPhoto(id, true, controller.signal).then(url => {
            if (controller.signal.aborted) return URL.revokeObjectURL(url);
            small = url;
            setThumbnail(url);
        }).catch(() => { if (!controller.signal.aborted) setThumbnail(null); });
        return () => {
            controller.abort();
            pending.current?.abort();
            if (small) URL.revokeObjectURL(small);
            if (original.current) URL.revokeObjectURL(original.current);
            original.current = null;
        };
    }, [id]);

    const open = async () => {
        if (pending.current) return;
        if (original.current) return handlePreview({ url: original.current }, undefined);
        const controller = new AbortController();
        pending.current = controller;
        setLoading(true);
        try {
            const url = await readPhoto(id, false, controller.signal);
            if (controller.signal.aborted) return URL.revokeObjectURL(url);
            original.current = url;
            handlePreview({ url }, undefined);
        } catch {
            if (!controller.signal.aborted) message.error('사업자등록증을 불러오지 못했어요.');
        } finally {
            pending.current = null;
            if (!controller.signal.aborted) setLoading(false);
        }
    };

    return <>
        <button type="button" className="reserve-list-photo-button reserve-license-photo" aria-label="사업자등록증 크게 보기"
            style={thumbnail === null ? undefined : size}
            onClick={open} aria-busy={loading || thumbnail === undefined} disabled={loading}>
            {loading ? <Spin size="small" /> : thumbnail === undefined ? <Bone width="100%" height="100%" pageLoading={false} />
                : thumbnail ? <ListPhoto src={thumbnail} alt="사업자등록증" onError={() => setThumbnail(null)}
                    onLoad={({ currentTarget }) => setSize(thumbnailSize(currentTarget.naturalWidth, currentTarget.naturalHeight))} />
                    : <PictureOutlined aria-hidden="true" />}
        </button>
        {previewNode}
    </>;
}

export default function BusinessLicensePhoto({ id }: { id: number }) {
    const revision = useAuthStore(state => state.sessionRevision);
    const active = useContext(WorkspaceActivityContext);
    return active ? <LicensePreview key={`${revision}:${id}`} id={id} /> : null;
}
