import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChatImagePicker from './ChatImagePicker';

describe('chat photo picker', () => {
    it('restarts attachment entry for replacement files even when their names match', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const first = new File(['first'], 'photo.png', { type: 'image/png' });
        const second = new File(['second'], 'photo.png', { type: 'image/png' });
        const view = render(<ChatImagePicker enabled file={first} onChange={vi.fn()} />);
        await screen.findByRole('button', { name: '첨부 사진 크게 보기' });
        const firstAttachment = view.container.querySelector('.reserve-chat-attachment');
        view.rerender(<ChatImagePicker enabled file={second} onChange={vi.fn()} />);
        await waitFor(() => expect(screen.getByAltText('첨부 사진')).toHaveAttribute('src', 'blob:second'));
        const image = screen.getByAltText('첨부 사진');
        Object.defineProperties(image, { naturalWidth: { value: 1206 }, naturalHeight: { value: 2622 } });
        fireEvent.load(image);
        const secondAttachment = image.closest('.reserve-chat-attachment');
        expect(secondAttachment).not.toBe(firstAttachment);
        expect(secondAttachment.style.inlineSize).toBe('88px');
        expect(secondAttachment.style.aspectRatio).toBe('1 / 1');
        const tools = secondAttachment.querySelector('.reserve-photo-actions');
        expect(Array.from(tools.children).map(element => element.tagName)).toEqual(['BUTTON', 'BUTTON']);
        expect(secondAttachment.style.animation).toContain('slideUpIn');
        await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:first'));
        view.unmount();
        expect(revoke).toHaveBeenCalledWith('blob:second');
        create.mockRestore(); revoke.mockRestore();
    });
    it('disables the affordance until the server is configured', () => {
        render(<ChatImagePicker enabled={false} onChange={vi.fn()} />);
        expect(screen.queryByRole('button', { name: '사진 첨부' })).toBeNull();
    });
    it('isolates an open file chooser and validation errors across conversations', () => {
        const onChange = vi.fn();
        const view = render(<ChatImagePicker enabled draftScope="first" onChange={onChange} />);
        const first = screen.getByLabelText('첨부할 사진 선택');
        fireEvent.change(first, { target: { files: [new File(['text'], 'file.svg', { type: 'image/svg+xml' })] } });
        expect(screen.getByRole('alert')).toHaveTextContent('JPG, PNG');
        view.rerender(<ChatImagePicker enabled draftScope="next" onChange={onChange} />);
        const second = screen.getByLabelText('첨부할 사진 선택');
        expect(second).not.toBe(first);
        expect(screen.queryByRole('alert')).toBeNull();
        const photo = new File(['image'], 'photo.png', { type: 'image/png' });
        fireEvent.change(first, { target: { files: [photo] } });
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.change(second, { target: { files: [photo] } });
        expect(onChange).toHaveBeenCalledWith(photo);
    });
    it('shows inline validation without sending unsupported or oversized files', () => {
        const onChange = vi.fn();
        render(<ChatImagePicker enabled onChange={onChange} />);
        const input = screen.getByLabelText('첨부할 사진 선택');
        fireEvent.change(input, { target: { files: [new File(['text'], 'file.svg', { type: 'image/svg+xml' })] } });
        expect(screen.getByRole('alert')).toHaveTextContent('JPG, PNG');
        const oversized = new File(['x'], 'large.png', { type: 'image/png' });
        Object.defineProperty(oversized, 'size', { value: 8 * 1024 * 1024 + 1 });
        fireEvent.change(input, { target: { files: [oversized] } });
        expect(screen.getByRole('alert')).toHaveTextContent('8MB 이하');
        expect(onChange).not.toHaveBeenCalled();
        const file = new File(['image'], 'photo.png', { type: 'image/png' });
        fireEvent.change(input, { target: { files: [file] } });
        expect(onChange).toHaveBeenCalledWith(file);
        expect(screen.queryByRole('alert')).toBeNull();
    });
    it('revokes the local preview when it leaves the composer', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const file = new File(['image'], 'photo.png', { type: 'image/png' });
        const view = render(<ChatImagePicker enabled file={file} onChange={vi.fn()} />);
        await act(async () => {});
        expect(screen.getByAltText('첨부 사진')).toHaveAttribute('src', 'blob:preview');
        view.unmount();
        expect(revoke).toHaveBeenCalledWith('blob:preview');
        create.mockRestore(); revoke.mockRestore();
    });
    it('opens the shared preview and revokes all photo URLs on removal', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:attachment');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const file = new File(['image'], 'photo.png', { type: 'image/png' });
        const view = render(<ChatImagePicker enabled file={file} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByRole('button', { name: '첨부 사진 크게 보기' }));
        await waitFor(() => expect(document.querySelector('.reserve-image-preview')).not.toBeNull());
        view.rerender(<ChatImagePicker enabled file={null} onChange={vi.fn()} />);
        await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:attachment'));
        await waitFor(() => expect(document.querySelector('.reserve-image-preview')).toBeNull());
        create.mockRestore(); revoke.mockRestore();
    });
    it('keeps Escape from closing the chat behind an attachment preview', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:attachment');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const keyDown = vi.fn();
        const file = new File(['image'], 'photo.png', { type: 'image/png' });
        const view = render(<div onKeyDown={keyDown}><ChatImagePicker enabled file={file} onChange={vi.fn()} /></div>);
        const thumbnail = await screen.findByRole('button', { name: '첨부 사진 크게 보기' });
        fireEvent.click(thumbnail);
        await waitFor(() => expect(document.querySelector('.reserve-image-preview')).not.toBeNull());

        fireEvent.keyDown(thumbnail, { key: 'Escape' });

        expect(keyDown).not.toHaveBeenCalled();
        view.unmount();
        create.mockRestore(); revoke.mockRestore();
    });
    it('keeps only an inert thumbnail for the shared exit animation and then releases it', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:exit');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const file = new File(['image'], 'photo.png', { type: 'image/png' });
        const view = render(<ChatImagePicker enabled file={file} onChange={vi.fn()} />);
        await screen.findByRole('button', { name: '첨부 사진 크게 보기' });
        const remove = screen.getByRole('button', { name: '첨부 사진 제거' });
        remove.focus();
        view.rerender(<ChatImagePicker enabled file={null} onChange={vi.fn()} />);
        const exiting = view.container.querySelector('.reserve-chat-attachment');
        expect(exiting).toHaveAttribute('inert');
        expect(exiting).not.toHaveAttribute('aria-hidden');
        expect(remove).toBeDisabled();
        expect(exiting.style.animation).toContain('slideUpOut');
        expect(screen.queryByRole('button', { name: '첨부 사진 크게 보기' })).toBeNull();
        expect(revoke).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(view.container.querySelector('.reserve-chat-attachment')).toBeNull();
            expect(revoke).toHaveBeenCalledWith('blob:exit');
        });
        create.mockRestore(); revoke.mockRestore();
    });
});
