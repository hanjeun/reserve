import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ChatImagePicker from '../chat/ChatImagePicker';
import ProfilePhotoGesture from './ProfilePhotoGesture';
import SortableImageUpload from './SortableImageUpload';
import { approachingTrash, attractPhoto, insideTrash } from '../../utils/photoTrash';

const photo = { uid: 'original', name: 'photo.jpg', status: 'done', url: '/photo.jpg' };
const target = new DOMRect(120, 360, 60, 60);
const frame = new DOMRect(0, 0, 100, 80);
const trash = () => document.querySelector('.reserve-photo-trash[data-open="true"] .reserve-photo-trash-target');

afterEach(() => vi.restoreAllMocks());

async function hold(node) {
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        if (this.classList.contains('reserve-photo-trash-target')) return target;
        if (this.classList.contains('reserve-sortable-upload-item')) return frame;
        return measure.call(this);
    });
    const touch = (clientX, clientY) => [{ clientX, clientY, identifier: 1, target: node }];
    const start = touch(40, 30);
    fireEvent.touchStart(node, { touches: start, changedTouches: start });
    expect(trash()).toBeNull();
    await waitFor(() => expect(trash()).toBeInTheDocument());
    expect(trash()).toHaveTextContent(/^$/);
    expect(trash().querySelector('svg')).toBeInTheDocument();
    return {
        move(x, y) {
            const current = touch(x, y);
            fireEvent.touchMove(node, { touches: current, changedTouches: current });
        },
        end(x, y) { fireEvent.touchEnd(node, { touches: [], changedTouches: touch(x, y) }); },
        cancel() { fireEvent.touchCancel(node, { touches: [], changedTouches: start }); },
    };
}

it('휴지통 쪽으로 끌 때 아래로 밀리지 않고, 양옆과 본문에서는 계속 정렬할 수 있어요', () => {
    expect(approachingTrash({ x: 165, y: 689 }, 390, 844)).toBe(true);
    expect(approachingTrash({ x: 195, y: 792 }, 390, 844)).toBe(true);
    expect(approachingTrash({ x: 30, y: 792 }, 390, 844)).toBe(false);
    expect(approachingTrash({ x: 195, y: 550 }, 390, 844)).toBe(false);
    expect(approachingTrash(null, 390, 844)).toBe(false);
});

it('끌리는 미리보기만 부드럽게 당기고 원의 모서리와 근처에 놓아도 삭제하지 않아요', () => {
    const magnet = attractPhoto(target);
    const move = x => magnet({ activatorEvent: new MouseEvent('mousedown', { clientX: 40, clientY: 30 }),
        active: { rect: { current: { initial: frame } } }, transform: { x, y: 360 } });
    expect(move(0).x).toBe(0);
    expect(move(55).x).toBeGreaterThan(55);
    expect(move(55).x).toBeLessThan(100);
    expect(move(110)).toEqual({ x: 100, y: 350 });
    expect(insideTrash({ x: 120, y: 360 }, target)).toBe(false);
    expect(insideTrash({ x: 95, y: 390 }, target)).toBe(false);
    expect(insideTrash({ x: 150, y: 390 }, target)).toBe(true);
});

it('한 장도 탭으로 확대하고 휴지통 안에 놓을 때만 기존 삭제 처리와 변경 알림을 실행해요', async () => {
    const onPreview = vi.fn();
    const onRemove = vi.fn();
    const onChange = vi.fn();
    const file = { ...photo };
    render(<SortableImageUpload listType="picture-card" fileList={[file]} maxCount={1}
        onPreview={onPreview} onRemove={onRemove} onChange={onChange} />);
    const tile = document.querySelector('.reserve-photo-quick-preview');
    fireEvent.click(tile);
    expect(onPreview).toHaveBeenCalledOnce();
    const drag = await hold(tile);
    drag.move(150, 390);
    await waitFor(() => expect(trash()).toHaveAttribute('data-over', 'true'));
    expect(onRemove).not.toHaveBeenCalled();
    drag.end(150, 390);
    fireEvent.click(tile, { detail: 1 });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ fileList: [] })));
    expect(onPreview).toHaveBeenCalledOnce();
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ uid: photo.uid }));
    expect(trash()).toBeNull();
});

it('삭제를 거부하는 기존 콜백과 잠금 상태를 존중해요', async () => {
    const onRemove = vi.fn().mockReturnValue(false);
    const onChange = vi.fn();
    const upload = disabled => <SortableImageUpload listType="picture-card" fileList={[photo]} disabled={disabled}
        onRemove={onRemove} onChange={onChange} />;
    const view = render(upload(false));
    const drag = await hold(document.querySelector('.reserve-photo-quick-preview'));
    drag.move(150, 390);
    await waitFor(() => expect(trash()).toHaveAttribute('data-over', 'true'));
    drag.end(150, 390);
    await waitFor(() => expect(onRemove).toHaveBeenCalledOnce());
    expect(onChange).not.toHaveBeenCalled();
    view.rerender(upload(true));
    expect(screen.getByRole('button', { name: 'photo.jpg 미리보기' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'photo.jpg 삭제' })).toBeNull();
});

it.each(['outside', 'releaseOutside', 'cancel', 'replace', 'locked'])('프로필을 끌다가 %s 상태가 되면 원래 사진을 유지해요', async mode => {
    const discard = vi.fn();
    const avatar = (src, disabled) => <ProfilePhotoGesture src={src} disabled={disabled} onDiscard={discard}>
        <button type="button">프로필</button>
    </ProfilePhotoGesture>;
    const view = render(avatar('/before.png', false));
    const drag = await hold(screen.getByText('프로필'));
    drag.move(150, 390);
    await waitFor(() => expect(trash()).toHaveAttribute('data-over', 'true'));
    if (mode === 'outside') {
        drag.move(124, 363);
        await waitFor(() => expect(trash()).toHaveAttribute('data-over', 'false'));
        drag.end(124, 363);
    } else if (mode === 'releaseOutside') drag.end(75, 390);
    else if (mode === 'cancel') drag.cancel();
    else {
        view.rerender(avatar(mode === 'replace' ? '/other.png' : '/before.png', mode === 'locked'));
        drag.end(150, 390);
    }
    expect(trash()).toBeNull();
    expect(discard).not.toHaveBeenCalled();
});

it('채팅의 한 장을 아래로 끌어도 같은 이름의 문서는 건드리지 않아요', async () => {
    const image = new File(['photo'], 'same.jpg', { type: 'image/jpeg' });
    const documentFile = new File(['document'], 'same.pdf', { type: 'application/pdf' });
    const onRemoveFile = vi.fn();
    render(<ChatImagePicker enabled allowDocuments files={[documentFile, image]} onRemoveFile={onRemoveFile} />);
    await screen.findByRole('button', { name: '첨부 사진 크게 보기' });
    const drag = await hold(document.querySelector('.reserve-photo-quick-preview'));
    drag.move(150, 390);
    await waitFor(() => expect(trash()).toHaveAttribute('data-over', 'true'));
    drag.end(150, 390);
    expect(onRemoveFile).toHaveBeenCalledExactlyOnceWith(image);
    expect(screen.getByText('same.pdf')).toBeInTheDocument();
});
