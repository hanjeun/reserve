import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import MailDraftModal from './MailDraftModal';
import MailPhotoStrip from './MailPhotoStrip';

const HTML = '<!DOCTYPE html><html><head></head><body>RESERVE 합성 메일</body></html>';

it('첨부 사진을 고른 순서와 주소를 유지하고 누른 사진부터 확대해요', async () => {
    const photos = [{ uid: 'a', url: 'blob:mail-photo-a' }, { uid: 'b', url: 'blob:mail-photo-b' }];
    render(<MailPhotoStrip photos={photos} />);
    const images = screen.getAllByRole('img', { name: '첨부 사진' });
    expect(images.map(image => image.getAttribute('src'))).toEqual(photos.map(photo => photo.url));
    await userEvent.click(screen.getAllByRole('button', { name: '첨부 사진 크게 보기' })[1]);
    await waitFor(() => expect(document.querySelector('.reserve-image-preview img')).toHaveAttribute('src', photos[1].url));
});

function setup(loadPreview, props = {}) {
    const onSend = vi.fn();
    render(<MemoryRouter><MailDraftModal title="메일" open onClose={vi.fn()} validate={() => true}
        onSend={onSend} previewFields={[]} loadPreview={loadPreview} {...props}><input aria-label="본문" /></MailDraftModal></MemoryRouter>);
    return { onSend, user: userEvent.setup() };
}

it('관리자 작성과 미리보기에서 사진과 문서를 함께 유지해요', async () => {
    const { onSend, user } = setup(vi.fn().mockResolvedValue(HTML), { allowDocuments: true });
    const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    const report = new File(['pdf'], '내역.pdf', { type: 'application/pdf' });
    await user.upload(await screen.findByLabelText('첨부 파일 선택'), [report, photo]);
    expect(screen.getByRole('dialog').closest('.reserve-feed-modal')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '내역.pdf 삭제' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'photo.jpg 삭제' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '미리보기' }));
    await screen.findByTitle('발송될 메일 디자인');
    expect(screen.getByRole('button', { name: '내역.pdf 미리보기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '첨부 사진 크게 보기' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith([report, photo]);
});

it('복원한 문서를 지우고 새 파일만 저장하며 합계 제한을 넘는 파일은 남기지 않아요', async () => {
    const onSaveDraft = vi.fn();
    const saved = new File(['old'], '기존.txt', { type: 'text/plain' });
    const { user } = setup(vi.fn(), { allowDocuments: true, initialPhotos: [saved], onSaveDraft });
    const picker = await screen.findByLabelText('첨부 파일 선택');
    const tooLarge = new File([new Uint8Array(6 * 1024 * 1024)], '크기.zip', { type: 'application/zip' });
    await user.upload(picker, tooLarge);
    expect(await screen.findByText('첨부 파일의 합계는 6MB 이하여야 해요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '기존.txt 삭제' }));
    const file = new File(['new'], '변경.csv', { type: 'application/vnd.ms-excel' });
    await user.upload(screen.getByLabelText('첨부 파일 선택'), file);
    await screen.findByRole('button', { name: '변경.csv 삭제' });
    await user.click(screen.getByRole('button', { name: '임시저장' }));
    expect(onSaveDraft).toHaveBeenCalledExactlyOnceWith([file]);
});

it('requires the full preview before sending and allows retry without losing the draft', async () => {
    const loadPreview = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(HTML);
    const { onSend, user } = setup(loadPreview);
    await user.click(await screen.findByRole('button', { name: '미리보기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('메일 미리보기를 불러오지 못했어요.');
    expect(onSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByTitle('발송될 메일 디자인')).toHaveAttribute('sandbox', '');
    expect(screen.getByTitle('발송될 메일 디자인').getAttribute('srcdoc')).toContain("default-src 'none'");
    expect(screen.getByTitle('발송될 메일 디자인').getAttribute('srcdoc')).not.toContain("font-src");
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith([]);
});

it('embeds the local brand font in the sandboxed outgoing preview only', async () => {
    const html = HTML.replace('RESERVE', '<span style="font-size:20px;font-weight:800;color:#3182f6;">RESERVE</span>');
    const { user, onSend } = setup(vi.fn().mockResolvedValue(html));
    await user.click(await screen.findByRole('button', { name: '미리보기' }));
    const frame = await screen.findByTitle('발송될 메일 디자인');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    const preview = frame.getAttribute('srcdoc');
    expect(preview).toContain("default-src 'none'; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    expect(preview).toContain('@font-face{font-family:ReserveMail;src:url("data:font/woff2;base64,');
    expect(onSend).not.toHaveBeenCalled();
});

it('discards a late preview when the user returns to editing', async () => {
    let resolve;
    const loadPreview = vi.fn(() => new Promise(done => { resolve = done; }));
    const { onSend, user } = setup(loadPreview);
    await user.click(await screen.findByRole('button', { name: '미리보기' }));
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '수정하기' }));
    expect(loadPreview.mock.calls[0][0].aborted).toBe(true);
    await act(async () => resolve(HTML));
    expect(screen.getByRole('textbox', { name: '본문' })).toBeInTheDocument();
    expect(screen.queryByTitle('발송될 메일 디자인')).not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
});

it.each([
    { label: '미리보기', widths: [100, 100], from: 0, to: 1, order: [1, 0] },
    { label: '삭제', widths: [100, 100], from: 0, to: 1, order: [1, 0] },
    { label: '삭제', widths: [136, 88, 88], from: 2, to: 0, order: [2, 0, 1] },
    { label: '미리보기', widths: [136, 88, 88], from: 2, to: 1, order: [0, 2, 1], dropNearEdge: true },
])('moves photo $from to $to from its $label half with widths $widths', async ({ label, widths, from, to, order, dropNearEdge }) => {
    const { onSend, user } = setup(vi.fn().mockResolvedValue(HTML));
    const files = widths.map((_, index) => new File(['photo'], `photo-${index}.png`, { type: 'image/png' }));
    const picker = await screen.findByLabelText('첨부 사진 선택');
    const list = picker.closest('.ant-upload-list-picture-card');
    const items = () => [...list.querySelectorAll('.reserve-sortable-upload-item')];
    const gap = 8;
    const photoRects = widths.map((width, index) => {
        const left = widths.slice(0, index).reduce((sum, size) => sum + size + gap, 0);
        const height = index === 0 && widths.length === 3 ? 64 : 100;
        return { x: left, y: 0, left, top: 0, width, height, right: left + width, bottom: height };
    });
    const measure = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return photoRects[items().indexOf(this)] ?? measure.call(this);
    });
    const bodyClick = vi.fn();
    try {
        await user.upload(picker, files);
        if (widths.length === 3) expect(list.closest('.reserve-picture-upload')).toHaveClass('reserve-picture-upload--trigger-hidden');
        const action = await screen.findByRole('button', { name: `${files[from].name} ${label}` });
        const nodes = items();
        const source = nodes[from];
        const destination = nodes[to];
        const rect = photoRects[from];
        const targetRect = photoRects[to];
        const startX = rect.left + rect.width * (label === '미리보기' ? 0.25 : 0.75);
        const endX = dropNearEdge ? targetRect.right - 8 : startX + targetRect.left + targetRect.width / 2 - rect.left - rect.width / 2;
        const touch = clientX => [{ identifier: 1, clientX, clientY: 40, target: action }];
        fireEvent.touchStart(action, { touches: touch(startX), changedTouches: touch(startX) });
        expect(source).not.toHaveClass('is-dragging');
        await waitFor(() => expect(source).toHaveClass('is-dragging'));
        fireEvent.touchMove(action, { touches: touch(endX), changedTouches: touch(endX) });
        await waitFor(() => expect(destination.style.transform).toContain('translate3d('));
        const displacement = destination.style.transform;
        fireEvent.touchEnd(action, { touches: [], changedTouches: touch(endX) });
        fireEvent.click(action, { detail: 1 });
        await waitFor(() => expect(items()).toEqual(order.map(index => nodes[index])));
        expect(document.querySelector('.reserve-image-preview')).not.toBeInTheDocument();
        const nextTargetRect = photoRects[order.indexOf(to)];
        expect(displacement).toBe(`translate3d(${nextTargetRect.left - targetRect.left}px, 0px, 0)`);
        // 드래그 직후의 클릭 차단이 풀려야 다음 입력이 미리보기 버튼에 전달된다.
        document.body.addEventListener('click', bodyClick);
        await waitFor(() => {
            fireEvent.click(document.body, { detail: 1, bubbles: false });
            expect(bodyClick).toHaveBeenCalledOnce();
        });
    } finally {
        document.body.removeEventListener('click', bodyClick);
        bounds.mockRestore();
    }

    await user.click(screen.getByRole('button', { name: '미리보기' }));
    await screen.findByTitle('발송될 메일 디자인');
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith(order.map(index => files[index]));
});
