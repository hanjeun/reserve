type ImageFile = Pick<File, 'name' | 'type' | 'size'>;
type UploadItem = { originFileObj?: Pick<Blob, 'size'> | null; size?: number } | null | undefined;

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';
export const PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_REQUEST_MB = 8;
export const MAX_IMAGE_REQUEST_BYTES = MAX_IMAGE_REQUEST_MB * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_EXTENSION = /\.(jpe?g|png|webp|gif)$/i;

export const imageFileError = (file: ImageFile | null | undefined, maxBytes = MAX_IMAGE_REQUEST_BYTES) => {
    if (!file) return '이미지 파일을 선택해주세요.';
    const hasAllowedType = ALLOWED_MIME_TYPES.has(file.type);
    const hasAllowedExtension = ALLOWED_EXTENSION.test(file.name ?? '');
    const hasDeclaredType = Boolean(file.type);
    const hasExtension = /\.[^.]+$/.test(file.name ?? '');
    if ((!hasAllowedType && !hasAllowedExtension)
        || (hasDeclaredType && !hasAllowedType)
        || (hasExtension && !hasAllowedExtension)) {
        return 'JPG · PNG · WEBP · GIF 이미지만 업로드할 수 있어요.';
    }
    if (file.size > maxBytes) {
        return `파일 크기는 ${Math.floor(maxBytes / 1024 / 1024)}MB 이하여야 해요.`;
    }
    return null;
};

// 원본 파일은 업로드에만 쓰고 미리보기에는 파일명 없는 이미지 바이트만 넘긴다.
export const profilePhotoPreviewUrl = (file: File) => {
    if (imageFileError(file, PROFILE_IMAGE_MAX_BYTES)) return undefined;
    const image = file.slice(0, file.size, file.type);
    const source = URL.createObjectURL(image);
    const id = source.slice(source.lastIndexOf('/') + 1);
    const preview = `blob:${window.location.origin}/${encodeURIComponent(id)}`;
    if (id && preview === source) return preview;
    URL.revokeObjectURL(source);
    return undefined;
};

export const uploadListBytes = (fileList: readonly UploadItem[] = []) => fileList.reduce(
    (total, item) => total + Number(item?.originFileObj?.size ?? item?.size ?? 0),
    0,
);
