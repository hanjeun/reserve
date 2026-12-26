import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { transitionEndName } from '@rc-component/motion/es/util/motion';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PhotoGallery from './PhotoGallery';
import useImagePreviewSwipe from '../../hooks/useImagePreviewSwipe';

beforeEach(() => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
        constructor(type, options = {}) {
            super(type, options);
            Object.defineProperties(this, { pointerId: { value: options.pointerId ?? 1 }, isPrimary: { value: options.isPrimary ?? true } });
        }
    });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const renderGallery = props => render(<PhotoGallery label="합성 가게" sources={['/one.png','/two.png']} {...props} />);
const current = node => node.querySelector('.slick-active').getAttribute('data-index');

function GalleryWithPreviewSwipe() {
    useImagePreviewSwipe();
    return <PhotoGallery label="합성 가게" sources={['/one.png', '/two.png']} />;
}

it('horizontal pointer swipe changes one photo while vertical scroll leaves the photo unchanged', async () => {
    const { container } = renderGallery();
    const gallery = container.querySelector('.reserve-store-gallery');
    expect(gallery).not.toHaveAttribute('data-photo-dots-visible');
    fireEvent.pointerDown(gallery, { clientX: 150, clientY: 40, button: 0 });
    fireEvent.pointerMove(gallery, { clientX: 146, clientY: 145 });
    fireEvent.pointerUp(gallery, { clientX: 146, clientY: 145 });
    expect(current(container)).toBe('0');
    expect(gallery).not.toHaveAttribute('data-photo-dots-visible');
    fireEvent.pointerDown(gallery, { clientX: 150, clientY: 40, button: 0 });
    fireEvent.pointerMove(gallery, { clientX: 129, clientY: 43 });
    fireEvent.pointerUp(gallery, { clientX: 129, clientY: 43 });
    await waitFor(() => expect(current(container)).toBe('1'));
    expect(gallery).toHaveAttribute('data-photo-dots-visible');
});
it('hands focus out of the outgoing photo before its slide becomes hidden', async () => {
    const slideChanged = vi.fn();
    const { container } = renderGallery({ onSlideChange: slideChanged });
    await waitFor(() => expect(slideChanged).toHaveBeenCalledWith(0));
    const gallery = container.querySelector('.reserve-store-gallery');
    const photo = container.querySelector('.slick-active .ant-image');
    photo.tabIndex = 0;
    photo.focus();
    expect(document.activeElement).toBe(photo);
    fireEvent.click(container.querySelectorAll('.slick-dots button')[1]);
    expect(document.activeElement).toBe(gallery);
    await waitFor(() => expect(container.querySelector('.slick-slide[data-index="0"]').inert).toBe(true));
});
it('does not cancel a non-cancelable touchend event', () => {
    const { container } = renderGallery();
    const event = new Event('touchend', { bubbles: true, cancelable: false });
    Object.defineProperty(event, 'changedTouches', { value: [{ clientX: 0, clientY: 0 }] });
    const cancel = vi.spyOn(event, 'preventDefault');
    act(() => container.querySelector('.slick-list').dispatchEvent(event));
    expect(cancel).not.toHaveBeenCalled();
});

it('keeps a short or edge mouse drag on the same image and centers the next image after a swipe', async () => {
    render(<GalleryWithPreviewSwipe />);
    fireEvent.click(screen.getByRole('button', { name: '합성 가게 사진 1 크게 보기' }));
    const dialog = await screen.findByRole('dialog');
    const body = dialog.querySelector('.ant-image-preview-body');
    const image = () => dialog.querySelector('.ant-image-preview-img');
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Object.defineProperty(body, 'animate', { value: animate });
    const drag = (x, y = 70) => {
        fireEvent.pointerDown(image(), { button: 0, clientX: 160, clientY: 70 });
        fireEvent.mouseDown(image(), { button: 0, clientX: 160, clientY: 70 });
        expect(dialog).not.toHaveClass('ant-image-preview-moving');
        fireEvent.pointerMove(image(), { clientX: x, clientY: y });
        fireEvent.mouseMove(window, { clientX: x, clientY: y });
        fireEvent.pointerUp(image(), { clientX: x, clientY: y });
        fireEvent.mouseUp(window, { clientX: x, clientY: y });
        expect(body.style.getPropertyValue('translate')).toBe('');
    };

    drag(135);
    expect(image()).toHaveAttribute('src', '/one.png');
    expect(animate).toHaveBeenLastCalledWith(expect.arrayContaining([{ translate: '-16.25px 0px', opacity: 1 }]),
        expect.objectContaining({ duration: 180 }));
    drag(230);
    expect(image()).toHaveAttribute('src', '/one.png');
    drag(154, 150);
    expect(image()).toHaveAttribute('src', '/one.png');
    drag(80);
    await waitFor(() => expect(image()).toHaveAttribute('src', '/two.png'));
    expect(image().style.transform).toContain('translate3d(0px, 0px, 0) scale3d(1, 1, 1)');
    expect(animate).toHaveBeenLastCalledWith(expect.arrayContaining([{ translate: '40px 0px', opacity: 0.85 }]),
        expect.objectContaining({ duration: 500 }));
});

it('opens the gallery preview in the iframe and keeps its keyboard and focus in that document', async () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const frameDocument = iframe.contentDocument;
    const frameWindow = frameDocument.defaultView;
    Object.defineProperties(frameWindow, {
        innerWidth: { value: 402, configurable: true },
        innerHeight: { value: 780, configurable: true },
    });
    const finishMotion = dialog => fireEvent(dialog, new frameWindow.Event(transitionEndName));
    const view = render(<PhotoGallery label="합성 가게" sources={['/one.png', '/two.png']} previewDocument={frameDocument} />,
        { container: frameDocument.body });
    try {
        const inFrame = within(frameDocument.body);
        const trigger = inFrame.getByRole('button', { name: '합성 가게 사진 1 크게 보기' });
        expect(trigger.querySelector('.ant-image-cover')).toBeInTheDocument();
        const parentOrigin = document.documentElement.style.getPropertyValue('--reserve-store-preview-origin-x');
        fireEvent.click(trigger);
        const dialog = await inFrame.findByRole('dialog');
        expect(document.querySelector('.ant-image-preview')).toBeNull();
        expect(frameDocument.documentElement).toHaveAttribute('data-store-preview-photo-open');
        expect(frameDocument.body.style.getPropertyValue('--reserve-store-preview-origin-x')).toBe('0px');
        expect(document.documentElement.style.getPropertyValue('--reserve-store-preview-origin-x')).toBe(parentOrigin);
        await waitFor(() => expect(dialog.className).toMatch(/ant-image-preview-fade-(appear|enter)-active/));
        finishMotion(dialog);
        await waitFor(() => expect(frameDocument.activeElement).toBe(dialog));

        fireEvent.keyDown(dialog, { key: 'ArrowRight' });
        await waitFor(() => expect(dialog.querySelector('img')).toHaveAttribute('src', '/two.png'));
        const pointer = (type, clientX, extra = {}) => {
            const event = new frameWindow.MouseEvent(type, { bubbles: true, button: 0, clientX, clientY: 44 });
            fireEvent(dialog.querySelector('img'), Object.assign(event, { isPrimary: true, pointerId: 1, pointerType: 'touch', ...extra }));
        };
        pointer('pointerdown', 120);
        pointer('pointermove', 190);
        pointer('pointercancel', 190);
        expect(dialog.querySelector('img')).toHaveAttribute('src', '/two.png');
        const points = (...xs) => xs.map((clientX, identifier) => ({ clientX, clientY: 44, identifier }));
        const body = dialog.querySelector('.ant-image-preview-body');
        pointer('pointerdown', 120);
        fireEvent.touchStart(dialog.querySelector('img'), { touches: points(120) });
        pointer('pointermove', 185);
        fireEvent.touchMove(dialog.querySelector('img'), { touches: points(185) });
        expect(body.style.getPropertyValue('translate')).not.toBe('');
        expect(dialog.querySelector('img').style.transform).toContain('translate3d(0px, 0px, 0)');
        pointer('pointerup', 190);
        fireEvent.touchEnd(dialog.querySelector('img'), { touches: [] });
        await waitFor(() => expect(dialog.querySelector('img')).toHaveAttribute('src', '/one.png'));
        expect(body.style.getPropertyValue('translate')).toBe('');
        const enlargedPhoto = dialog.querySelector('img');
        Object.defineProperties(enlargedPhoto, {
            width: { value: 200, configurable: true },
            height: { value: 160, configurable: true },
            offsetLeft: { value: 101, configurable: true },
            offsetTop: { value: 310, configurable: true },
        });
        fireEvent.click(within(dialog).getByRole('button', { name: 'zoomIn' }));
        await waitFor(() => expect(enlargedPhoto.style.transform).toContain('translate3d(0px, 0px, 0) scale3d(1.5, 1.5, 1)'));
        fireEvent.mouseDown(enlargedPhoto, { button: 0, clientX: 130, clientY: 170 });
        fireEvent.mouseMove(frameWindow, { clientX: 155, clientY: 180 });
        await waitFor(() => expect(enlargedPhoto.style.transform).toContain('translate3d(25px, 10px, 0)'));
        fireEvent.mouseUp(frameWindow);

        fireEvent.keyDown(dialog, { key: 'ArrowRight' });
        await waitFor(() => expect(dialog.querySelector('img')).toHaveAttribute('src', '/two.png'));
        pointer('pointerdown', 120);
        fireEvent.touchStart(dialog.querySelector('img'), { touches: points(120) });
        pointer('pointerdown', 200, { isPrimary: false, pointerId: 2 });
        fireEvent.touchStart(dialog.querySelector('img'), { touches: points(120, 200) });
        fireEvent.touchMove(dialog.querySelector('img'), { touches: points(80, 200) });
        await waitFor(() => expect(dialog.querySelector('img').style.transform).toContain('scale3d(1.5, 1.5, 1)'));
        pointer('pointerup', 190);
        fireEvent.touchEnd(dialog.querySelector('img'), { touches: [] });
        expect(dialog.querySelector('img')).toHaveAttribute('src', '/two.png');

        fireEvent.keyDown(dialog, { key: 'Escape' });
        await waitFor(() => expect(dialog).toHaveClass('ant-image-preview-fade-leave-active'));
        finishMotion(dialog);
        await waitFor(() => {
            expect(frameDocument.documentElement).not.toHaveAttribute('data-store-preview-photo-open');
            expect(frameDocument.activeElement).toBe(trigger);
        });
    } finally {
        view.unmount();
        iframe.remove();
    }
});
