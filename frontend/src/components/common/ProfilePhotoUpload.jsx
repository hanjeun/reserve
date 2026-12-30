import { useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Upload } from 'antd';
import LoadingUpload from './LoadingUpload';
import ProfilePhotoGesture from './ProfilePhotoGesture';
import ImageUploadButton from './ImageUploadButton';
import LoadingStatus from './LoadingStatus';
import { SpinIndicator } from './Loading';
import useImagePreview from '../../hooks/useImagePreview';
import { IMAGE_ACCEPT, imageFileError } from '../../utils/imageUploadPolicy';
import { colors, fontSize } from '../../styles/tokens';

const PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** 채팅 관리의 원형 프로필 사진도 공통 업로드·확대 경계를 사용한다. */
export default function ProfilePhotoUpload({ src, disabled = false, uploading = false, onSelect, onRemove, label = '프로필 사진' }) {
    const selecting = useRef(false);
    const [error, setError] = useState('');
    const { handlePreview, previewNode, suppressLinkNavigation } = useImagePreview();
    const locked = disabled || uploading;
    const files = src ? [{ uid: 'profile-photo', name: label, status: 'done', url: src, thumbUrl: src }] : [];
    const select = async file => {
        if (locked || selecting.current) return Upload.LIST_IGNORE;
        const error = imageFileError(file, PROFILE_IMAGE_MAX_BYTES);
        if (error) { setError(error); return Upload.LIST_IGNORE; }
        selecting.current = true;
        setError('');
        try { await onSelect(file); }
        finally { selecting.current = false; }
        return Upload.LIST_IGNORE;
    };
    const remove = () => {
        if (locked || selecting.current) return false;
        setError('');
        onRemove?.();
        return true;
    };
    return <div style={{ width: '100%' }}>
        <LoadingUpload className="reserve-profile-photo-upload" listType="picture-circle" fileList={files} maxCount={1} multiple={false}
            accept={IMAGE_ACCEPT} disabled={locked} aria-label={label} beforeUpload={select}
            itemRender={(item, file, current, actions) => <ProfilePhotoGesture src={file.url}
                disabled={locked || !current.includes(file)} onDiscard={onRemove ? actions.remove : undefined}>{item}</ProfilePhotoGesture>}
            onClickCapture={suppressLinkNavigation} onPreview={file => handlePreview(file, files)} onRemove={remove}
            showUploadList={{ showPreviewIcon: true, showRemoveIcon: Boolean(onRemove), showDownloadIcon: false }}>
            {files.length === 0 && <button type="button" className="reserve-profile-image-button" aria-label={`${label} 선택`} disabled={locked}
                style={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', fontSize: 'inherit',
                    cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.6 : 1, transition: 'opacity .2s' }}>
                <ImageUploadButton />
            </button>}
        </LoadingUpload>
        <div className="reserve-photo-upload-caption" style={{ margin: '4px 0 0', fontSize: fontSize.xs, color: colors.text.tertiary }}>
            <span>한 장 · 5MB 이하</span>
            {uploading && <LoadingStatus className="reserve-photo-upload-progress" aria-label="사진을 올리고 있어요.">
                <span aria-hidden="true"><SpinIndicator /></span>
            </LoadingStatus>}
        </div>
        {error && <p role="alert" style={{ margin: '8px 0 0', color: colors.error.main, fontSize: fontSize.sm }}>{error}</p>}
        {previewNode}
    </div>;
}
ProfilePhotoUpload.propTypes = { src: PropTypes.string, disabled: PropTypes.bool, uploading: PropTypes.bool, onSelect: PropTypes.func.isRequired,
    onRemove: PropTypes.func, label: PropTypes.string };
