import useImagePreview from '../../hooks/useImagePreview';
import ListPhoto from './ListPhoto';
import { FormField } from './FormModal';

type Photo = { uid: string; url: string };

export default function MailPhotoStrip({ photos }: { photos: readonly Photo[] }) {
    const { previewOpen, handlePreview, handleCancel, previewNode } = useImagePreview();
    if (!photos.length) return null;
    return <FormField label="첨부 사진">
        <div className="reserve-mail-photo-strip">
            {photos.map(photo => <button key={photo.uid} type="button" className="reserve-mail-file__preview"
                aria-label="첨부 사진 크게 보기" onClick={() => handlePreview(photo, photos)}
                onKeyDown={event => {
                    if (event.key === 'Escape' && previewOpen) { event.stopPropagation(); handleCancel(); }
                }}>
                <ListPhoto src={photo.url} alt="첨부 사진" />
            </button>)}
            {previewNode}
        </div>
    </FormField>;
}
