import { useId } from 'react';
import PropTypes from 'prop-types';
import useInputModality from '../../hooks/useInputModality';
import useTouchTapGuard from '../../hooks/useTouchTapGuard';
import { PHOTO_SORT_HOLD_MS } from '../../utils/photoPreview';
import Avatar from './Avatar';
import SortablePhotoList, { SortablePhotoItem } from './SortablePhotoList';

// 탭으로 변경하는 원형 사진은 길게 끌 때만 공통 휴지통을 사용한다.
export default function ProfilePhotoGesture({ src, disabled, onDiscard, children }) {
    const id = useId();
    const modality = useInputModality();
    const tap = useTouchTapGuard(PHOTO_SORT_HOLD_MS);
    const locked = disabled || !src || !onDiscard;
    return <SortablePhotoList ids={[id]} disabled={locked} revision={src}
        renderPreview={() => <Avatar src={src} size={80} style={{ width: '100%', height: '100%' }} draggable={false} />}>
        <SortablePhotoItem id={id} disabled={locked} onDiscard={onDiscard} touchOnly className="reserve-profile-photo-gesture">
            <div data-input-modality={modality} {...(!locked && tap)}>{children}</div>
        </SortablePhotoItem>
    </SortablePhotoList>;
}
ProfilePhotoGesture.propTypes = {
    src: PropTypes.string, disabled: PropTypes.bool, onDiscard: PropTypes.func, children: PropTypes.node.isRequired,
};
