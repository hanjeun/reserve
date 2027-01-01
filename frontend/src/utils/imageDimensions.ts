/* 유효한 양수의 원본 크기만 이미지 배치 예약에 사용한다. */
export const imageDimensions = (value?: { width?: number | null; height?: number | null } | null) => value?.width != null && value.height != null
    && Number.isSafeInteger(value.width) && value.width > 0
    && Number.isSafeInteger(value.height) && value.height > 0
    ? { width: value.width, height: value.height } : null;

// 대화와 서류 상세에서 긴 변을 같은 크기로 제한해요.
const THUMBNAIL_DISPLAY_EDGE = 112;

export function thumbnailSize(width?: number, height?: number) {
    const size = imageDimensions({ width, height });
    const ratio = size ? size.width / size.height : 1;
    return {
        width: THUMBNAIL_DISPLAY_EDGE * Math.min(1, ratio),
        height: THUMBNAIL_DISPLAY_EDGE * Math.min(1, 1 / ratio),
    };
}

export type StorePhoto = {
    mainImageUrl?: string | null;
    mainImageWidth?: number | null;
    mainImageHeight?: number | null;
    squareListImage?: boolean;
};

export const storePhotoSize = (store?: StorePhoto) => store?.mainImageUrl
    ? imageDimensions({ width: store.mainImageWidth, height: store.mainImageHeight }) : null;

// 목록의 정사각형 칸 안에서 원본보다 키우지 않고 가운데에 맞춰요.
export function storeRowPhotoSize(store?: StorePhoto) {
    const size = storePhotoSize(store);
    if (!size || store?.squareListImage) return null;
    const side = Math.max(size.width, size.height);
    return {
        width: `min(${size.width}px, ${size.width / side * 100}%)`,
        height: `min(${size.height}px, ${size.height / side * 100}%)`,
    };
}
