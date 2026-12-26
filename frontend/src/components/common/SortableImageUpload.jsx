import { useCallback } from 'react';
import PropTypes from 'prop-types';
import { ConfigProvider } from 'antd';
import { arrayMove } from '@dnd-kit/sortable';
import LoadingUpload from './LoadingUpload';
import PhotoUploadThumbnail from './PhotoUploadThumbnail';
import SortablePhotoList, { SortablePhotoItem } from './SortablePhotoList';

/**
 * @template {{uid: string, name: string, url?: string, thumbUrl?: string, originFileObj?: File}} T
 * @param {Omit<import('antd').UploadProps, 'fileList' | 'onPreview' | 'onRemove'> & {
 *   fileList?: T[], onReorder?: (items: T[]) => void, onDiscard?: (id: string) => void, showTrigger?: boolean,
 *   onPreview?: (item: T) => void, onRemove?: (item: T) => boolean | void | Promise<boolean | void>,
 *   onClickCapture?: import('react').MouseEventHandler<HTMLElement>
 * }} props
 */
const SortableImageUpload = ({ fileList = [], onReorder, onDiscard, className, children, itemRender, disabled: disabledProp, ...uploadProps }) => {
    const { componentDisabled } = ConfigProvider.useConfig();
    // 기존 가게 Form의 disabled도 그대로 상속한다. 업로드와 드래그가 같은 잠금을 쓴다.
    const disabled = disabledProp ?? componentDisabled;
    const renderSortableItem = useCallback((originNode, file, files, actions) => {
        const item = itemRender ? itemRender(originNode, file, files, actions) : originNode;
        const sortable = !disabled && (files.length > 1 || Boolean(onDiscard)) && files.some(current => current.uid === file.uid);
        return <SortablePhotoItem id={file.uid} grid disabled={!sortable}>
            {dragging => file.status === 'error' && dragging ? item.props.children : item}
        </SortablePhotoItem>;
    }, [disabled, itemRender, onDiscard]);

    const movePhoto = (source, destination) => {
        const from = fileList.findIndex(file => file.uid === source);
        const to = fileList.findIndex(file => file.uid === destination);
        onReorder?.(arrayMove(fileList, from, to));
    };

    const previewPhoto = id => {
        const file = fileList.find(candidate => candidate.uid === id);
        if (!file) return null;
        const local = !file.url && file.originFileObj instanceof Blob ? file.originFileObj : undefined;
        return <PhotoUploadThumbnail alt="" src={local ? undefined : file.thumbUrl || file.url} file={local} />;
    };

    // 사진 전체를 터치 미리보기로 쓸 때는 끌어서 삭제하는 경로도 있어야 한다.
    return <SortablePhotoList ids={fileList.map(file => file.uid)} disabled={disabled} onMove={movePhoto} grid
        onDiscard={onDiscard} renderPreview={previewPhoto}>
        <LoadingUpload {...uploadProps} disabled={disabled} fileList={fileList} itemRender={renderSortableItem}
            className={['reserve-picture-upload--grid', className].filter(Boolean).join(' ')} touchPreview={Boolean(onDiscard)}>
            {children}
        </LoadingUpload>
    </SortablePhotoList>;
};

SortableImageUpload.propTypes = {
    itemRender: PropTypes.func,
    fileList: PropTypes.arrayOf(PropTypes.object),
    onReorder: PropTypes.func,
    onDiscard: PropTypes.func,
    className: PropTypes.string,
    children: PropTypes.node,
    disabled: PropTypes.bool,
};

export default SortableImageUpload;
