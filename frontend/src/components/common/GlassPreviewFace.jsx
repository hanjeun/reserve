import { useGlassPreview } from './glassPreviewContext';

export default function GlassPreviewFace({ dialog = false }) {
    const glass = useGlassPreview();
    const Face = dialog ? glass?.DialogFace : glass?.CardFace;
    return Face ? <Face /> : null;
}
