import React from 'react';
import { Form, Upload, Divider, Switch } from 'antd';
import {
    IMAGE_ACCEPT,
    MAX_IMAGE_REQUEST_BYTES,
    MAX_IMAGE_REQUEST_MB,
    imageFileError,
    uploadListBytes,
} from '../../../utils/imageUploadPolicy';
import SortableImageUpload from '../../common/SortableImageUpload';
import ImageUploadButton from '../../common/ImageUploadButton';
import LoadingImage from '../../common/LoadingImage';
import SegmentedControl from '../../common/SegmentedControl';
import useMessage from '../../../hooks/useMessage';

const listImageOptions = [{ value: 'original', label: '원본 비율' }, { value: 'square', label: '1:1 둥근 네모' }];

function StoreListImageChoice({ value = false, onChange, id, src }) {
    return <div className="reserve-store-list-image-choice">
        <SegmentedControl id={id} aria-label="목록 사진 모양" options={listImageOptions}
            value={value ? 'square' : 'original'} onChange={mode => onChange?.(mode === 'square')} block={false} />
        {src && <span className="reserve-store-list-row-image">
            <LoadingImage src={src} className="reserve-store-list-row-photo" data-square={value || undefined} alt="목록 사진 미리보기" />
        </span>}
    </div>;
}

/*
 * Upload의 fileList만 검증 값으로 전달해 빈 배열의 필수 검증을 유지한다. 실제 파일 전송은 폼 상태에서 관리한다.
 */
const normFileList = (e) => (Array.isArray(e) ? e : e?.fileList ?? []);

/**
 * 가게 이미지 업로드 섹션
 */
const StoreImages = ({
    mainImage = [],
    mainImagePreview,
    detailImages = [],
    onMainImageChange,
    onDetailImagesChange,
    onPreview,
    onPreviewClickCapture,
    mainImageRequired = true,
}) => {
    const { message } = useMessage();
    const validateImage = file => {
        const error = imageFileError(file);
        if (!error) return false;
        message.error(error);
        return Upload.LIST_IGNORE;
    };
    const withinRequestLimit = (nextMain, nextDetails) => {
        if (uploadListBytes([...nextMain, ...nextDetails]) <= MAX_IMAGE_REQUEST_BYTES) return true;
        message.error(`새로 올리는 이미지 전체 합계는 ${MAX_IMAGE_REQUEST_MB}MB 이하여야 해요.`);
        return false;
    };

    const handleMainChange = (event) => {
        const next = event.fileList.slice(-1);
        if (withinRequestLimit(next, detailImages)) onMainImageChange({ ...event, fileList: next });
    };

    const handleDetailsChange = (event) => {
        const next = event.fileList.slice(0, 5);
        if (withinRequestLimit(mainImage, next)) onDetailImagesChange({ ...event, fileList: next });
    };

    return (
        <>
            <Divider>이미지 등록</Divider>

            {/* 대표 이미지 */}
            <Form.Item
                className="reserve-store-photo-field"
                label="대표 이미지"
                htmlFor={mainImage.length ? null : undefined}
                name="mainImage"
                getValueFromEvent={normFileList}
                extra={<span>대표 이미지는 가게 카드와 고객의 가게 문의 채팅 사진에 표시돼요. 변경하면 채팅 사진도 함께 바뀌어요.<br />JPG · PNG · WEBP · GIF / 새 이미지 전체 합계 최대 {MAX_IMAGE_REQUEST_MB}MB</span>}
                rules={mainImageRequired ? [{ required: true, message: '대표 이미지를 등록해주세요' }] : []}
            >
                <SortableImageUpload
                    listType="picture-card"
                    fileList={mainImage}
                    onChange={handleMainChange}
                    onDiscard={id => handleMainChange({ fileList: mainImage.filter(file => file.uid !== id) })}
                    onPreview={onPreview}
                    beforeUpload={validateImage}
                    maxCount={1}
                    showTrigger={mainImage.length === 0}
                    accept={IMAGE_ACCEPT}
                    onClickCapture={onPreviewClickCapture}
                >
                    <ImageUploadButton />
                </SortableImageUpload>
            </Form.Item>

            <Form.Item htmlFor={null} className="reserve-store-photo-field" label="목록 사진 모양" name="squareListImage" extra="가게 목록의 대표 사진에 적용돼요.">
                <StoreListImageChoice src={mainImagePreview || mainImage[0]?.url || mainImage[0]?.thumbUrl} />
            </Form.Item>

            {/* 상세 이미지 */}
            <Form.Item
                className="reserve-store-photo-field"
                label="상세 이미지 (최대 5장)"
                htmlFor={detailImages.length >= 5 ? null : undefined}
                name="detailImages"
                getValueFromEvent={normFileList}
                extra={<span>사진을 끌어 순서를 바꿀 수 있어요. 휴대폰에서는 사진을 길게 누른 뒤 끌어주세요. 짧게 누르면 크게 볼 수 있고, 아래 휴지통에 놓으면 삭제돼요.<br />JPG · PNG · WEBP · GIF / 대표 이미지와 합쳐 최대 {MAX_IMAGE_REQUEST_MB}MB</span>}
            >
                {/* 순서가 곧 가게 상세의 사진 순서다. 기존·새 사진이 섞여도 서버가 이 순서로 저장한다(useStoreForm detailImageOrder). */}
                <SortableImageUpload
                    listType="picture-card"
                    fileList={detailImages}
                    onReorder={(next) => onDetailImagesChange({ fileList: next })}
                    onDiscard={id => handleDetailsChange({ fileList: detailImages.filter(file => file.uid !== id) })}
                    onChange={handleDetailsChange}
                    onPreview={(file) => onPreview(file, detailImages)}
                    beforeUpload={validateImage}
                    maxCount={5}
                    showTrigger={detailImages.length < 5}
                    multiple
                    accept={IMAGE_ACCEPT}
                    onClickCapture={onPreviewClickCapture}
                >
                    <ImageUploadButton />
                </SortableImageUpload>
            </Form.Item>
            <Form.Item
                className="reserve-store-photo-field reserve-store-photo-autoplay"
                label="사진 자동 넘김"
                name="imageAutoplayEnabled"
                valuePropName="checked"
                extra="가게 상세의 사진을 자동으로 넘겨요. 끄면 직접 넘길 수 있어요."
            >
                <Switch />
            </Form.Item>
        </>
    );
};

export default StoreImages;
