import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChatComposer from './ChatComposer';

const props = () => ({ value: '안녕하세요', onChange: vi.fn(), onSend: vi.fn(), onFileChange: vi.fn() });
const tools = () => screen.getByRole('button', { name: '채팅 입력 도구' });
async function openEmoji() {
    fireEvent.click(tools());
    fireEvent.click(await screen.findByRole('menuitem', { name: '이모지 선택' }));
}

describe('shared chat composer', () => {
    it('offers a retry for image settings without disabling text or losing the draft', () => {
        const inputProps = props();
        const retry = vi.fn();
        render(<ChatComposer {...inputProps} imageError={{ code: 'ERR_NETWORK' }} onImageRetry={retry} />);
        expect(screen.getByRole('alert')).toHaveTextContent('사진 첨부 설정을 불러오지 못했어요.');
        expect(screen.getByRole('alert')).toHaveTextContent('서버에 연결할 수 없어요.');
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeDisabled();
        expect(screen.getByRole('textbox')).toHaveValue('안녕하세요');
        expect(screen.getByRole('textbox')).toBeEnabled();
        expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(retry).toHaveBeenCalledOnce();
    });
    it('reserves a disabled attachment control while the image setting is loading', () => {
        const inputProps = props();
        const view = render(<ChatComposer {...inputProps} imageLoading disabled />);
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeDisabled();
        expect(tools()).toBeDisabled();
        view.rerender(<ChatComposer {...inputProps} imageLoading />);
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeDisabled();
        expect(tools()).toBeEnabled();
        expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
        view.rerender(<ChatComposer {...inputProps} imageEnabled />);
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeEnabled();
    });
    it('hides attachments when the feature setting resolves to disabled', () => {
        const inputProps = props();
        const view = render(<ChatComposer {...inputProps} imageLoading />);
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeDisabled();
        view.rerender(<ChatComposer {...inputProps} />);
        expect(screen.queryByLabelText('첨부할 사진 선택')).not.toBeInTheDocument();
        expect(tools()).toBeEnabled();
    });
    it('sends with Enter but not during IME composition or Shift+Enter', () => {
        const inputProps = props();
        render(<ChatComposer {...inputProps} />);
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
        fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
        expect(inputProps.onSend).not.toHaveBeenCalled();
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(inputProps.onSend).toHaveBeenCalledOnce();
    });

    it('keeps the same input when compact text wraps, gains a newline, or shrinks back to one line', () => {
        const propsForInput = props();
        const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
        const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
            return this.classList.contains('reserve-chat-compose-probe') && this.textContent.length > 60 ? 48 : 24;
        });
        try {
            const view = render(<ChatComposer {...propsForInput} />);
            const input = screen.getByRole('textbox');
            const surface = input.closest('.reserve-chat-composer');
            expect(input).toHaveAttribute('rows', '1');
            expect(surface).not.toHaveAttribute('data-expanded');
            view.rerender(<ChatComposer {...propsForInput} value={'가게'.repeat(40)} />);
            expect(surface).toHaveAttribute('data-expanded');
            view.rerender(<ChatComposer {...propsForInput} value={'첫 줄\n둘째 줄'} />);
            expect(surface).toHaveAttribute('data-expanded');
            view.rerender(<ChatComposer {...propsForInput} value="한 줄" />);
            expect(surface).not.toHaveAttribute('data-expanded');
            expect(screen.getByRole('textbox')).toBe(input);
        } finally {
            width.mockRestore();
            height.mockRestore();
        }
    });

    it('opens the compact attachment menu and uses the existing picker without losing the draft', async () => {
        const inputProps = props();
        const stage = vi.fn();
        render(<ChatComposer {...inputProps} imageEnabled allowDocuments onStageFiles={stage} />);
        const toggle = screen.getByRole('button', { name: '채팅 입력 도구' });
        const glyph = toggle.querySelector('.reserve-chat-attach-glyph');
        const fileInput = screen.getByLabelText('첨부할 파일 선택');
        const select = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(glyph).toHaveAttribute('data-open', 'true');
        const entry = await screen.findByRole('menuitem', { name: '파일 선택' });
        fireEvent.keyDown(entry, { key: 'Escape' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveFocus();
        expect(toggle.querySelector('.reserve-chat-attach-glyph')).toBe(glyph);
        expect(glyph).toHaveAttribute('data-open', 'false');
        fireEvent.click(toggle);
        fireEvent.click(await screen.findByRole('menuitem', { name: '파일 선택' }));
        expect(select).toHaveBeenCalledOnce();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveFocus();
        const file = new File(['photo'], 'photo.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [file] } });
        expect(stage).toHaveBeenCalledWith([file]);
        expect(screen.getByRole('textbox')).toHaveValue('안녕하세요');
        expect(screen.getByRole('textbox')).toBeEnabled();
    });
    it('keeps emoji selection under the same plus button without offering uploads in a text-only chat', async () => {
        const inputProps = props();
        render(<div className="reserve-messenger-panel-shell"><ChatComposer {...inputProps} /></div>);
        const toggle = screen.getByRole('button', { name: '채팅 입력 도구' });
        const editor = screen.getByRole('textbox', { name: '메시지 입력' });
        editor.setSelectionRange(2, 2);
        expect(screen.queryByRole('button', { name: '이모지 선택' })).toBeNull();
        fireEvent.click(toggle);
        expect(screen.queryByRole('menuitem', { name: /파일|사진/ })).toBeNull();
        const emojiItem = await screen.findByRole('menuitem', { name: '이모지 선택' });
        expect(emojiItem.closest('.ant-popover')).toHaveClass('reserve-chat-panel-popover');
        expect(emojiItem.closest('.ant-popover-container')).toHaveClass('reserve-chat-tools-popover');
        fireEvent.click(emojiItem);
        const coffee = await screen.findByRole('button', { name: '커피 ☕' });
        expect(coffee.closest('.ant-popover')).toHaveClass('reserve-chat-panel-popover');
        expect(coffee.closest('.ant-popover-container')).not.toHaveClass('reserve-chat-tools-popover');
        fireEvent.click(coffee);
        expect(inputProps.onChange).toHaveBeenCalledWith('안녕☕하세요');
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await waitFor(() => expect(editor).toHaveFocus());
    });
    it('keeps pointer focus on the trigger and enters the compact menu with a keyboard arrow', async () => {
        render(<ChatComposer {...props()} />);
        const trigger = screen.getByRole('button', { name: '채팅 입력 도구' });
        trigger.focus();
        fireEvent.click(trigger, { detail: 1 });
        const emoji = await screen.findByRole('menuitem', { name: '이모지 선택' });
        expect(emoji.closest('.ant-popover')).not.toHaveClass('reserve-chat-panel-popover');
        expect(trigger).toHaveFocus();
        expect(emoji).not.toHaveFocus();
        fireEvent.keyDown(trigger, { key: 'ArrowDown' });
        await waitFor(() => expect(emoji).toHaveFocus());
        fireEvent.keyDown(emoji, { key: 'Escape' });
        expect(trigger).toHaveFocus();
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
    it('opens at the last action with ArrowUp and keeps Tab navigation relative to the tool button', async () => {
        render(<ChatComposer {...props()} imageEnabled />);
        const trigger = tools();
        trigger.focus();
        fireEvent.keyDown(trigger, { key: 'ArrowUp' });
        const emoji = await screen.findByRole('menuitem', { name: '이모지 선택' });
        await waitFor(() => expect(emoji).toHaveFocus());
        expect(screen.getByRole('menu', { name: '채팅 입력 도구' })).toHaveAttribute('id', trigger.getAttribute('aria-controls'));
        expect(fireEvent.keyDown(emoji, { key: 'Tab' })).toBe(true);
        expect(trigger).toHaveFocus();
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
    it('skips unavailable files and uses Space to enter emoji search without sending', async () => {
        const inputProps = props();
        render(<ChatComposer {...inputProps} imageLoading />);
        const trigger = tools();
        trigger.focus();
        fireEvent.keyDown(trigger, { key: 'ArrowDown' });
        const emoji = await screen.findByRole('menuitem', { name: '이모지 선택' });
        expect(screen.getByRole('menuitem', { name: '사진 선택' })).toHaveAttribute('aria-disabled', 'true');
        await waitFor(() => expect(emoji).toHaveFocus());
        fireEvent.keyDown(emoji, { key: ' ' });
        expect(await screen.findByRole('searchbox')).toHaveFocus();
        expect(inputProps.onSend).not.toHaveBeenCalled();
    });
    it('returns focus to the tools after removing the last document', () => {
        const note = new File(['note'], 'note.txt', { type: 'text/plain' });
        const remove = vi.fn();
        const inputProps = { ...props(), imageEnabled: true, allowDocuments: true, onRemoveFile: remove };
        const view = render(<ChatComposer {...inputProps} files={[note]} />);
        const button = screen.getByRole('button', { name: '첨부 파일 제거: note.txt' });
        button.focus();
        fireEvent.click(button);
        expect(remove).toHaveBeenCalledWith(note);
        view.rerender(<ChatComposer {...inputProps} files={[]} />);
        expect(tools()).toHaveFocus();
    });
    it('adds a searched Unicode emoji at the text selection without sending', async () => {
        const inputProps = props();
        render(<ChatComposer {...inputProps} />);
        const input = screen.getByRole('textbox', { name: '메시지 입력' });
        input.setSelectionRange(0, 2);
        await openEmoji();
        fireEvent.change(await screen.findByRole('searchbox', { name: '이모지 검색' }), { target: { value: 'coffee' } });
        fireEvent.click(screen.getByRole('button', { name: '커피 ☕' }));
        expect(inputProps.onChange).toHaveBeenCalledWith('☕하세요');
        expect(inputProps.onSend).not.toHaveBeenCalled();
        await waitFor(() => expect(input).toHaveFocus());
    });
    it('does not exceed the message limit and supports Escape back to the trigger', async () => {
        const inputProps = { ...props(), value: 'a'.repeat(2000) };
        render(<ChatComposer {...inputProps} />);
        screen.getByRole('textbox').setSelectionRange(2000, 2000);
        const trigger = tools();
        await openEmoji();
        const search = await screen.findByRole('searchbox');
        fireEvent.click(screen.getByRole('button', { name: '웃음 😀' }));
        expect(inputProps.onChange).not.toHaveBeenCalled();
        fireEvent.keyDown(search, { key: 'Escape' });
        expect(trigger).toHaveFocus();
    });
    it('does not force a touch keyboard when opening or selecting an emoji', async () => {
        const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query === '(pointer: coarse)',
            media: query, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
        const inputProps = props();
        render(<ChatComposer {...inputProps} />);
        const trigger = tools();
        await openEmoji();
        const search = await screen.findByRole('searchbox');
        expect(search).not.toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: '미소 😊' }));
        await waitFor(() => expect(trigger).toHaveFocus());
        expect(screen.getByRole('textbox')).not.toHaveFocus();
        media.mockRestore();
    });
    it('supports Escape from an emoji button without selecting or sending it', async () => {
        const inputProps = props();
        render(<ChatComposer {...inputProps} />);
        const trigger = tools();
        await openEmoji();
        const emoji = await screen.findByRole('button', { name: '커피 ☕' });
        emoji.focus();
        fireEvent.keyDown(emoji, { key: 'Escape' });
        expect(trigger).toHaveFocus();
        expect(inputProps.onChange).not.toHaveBeenCalled();
        expect(inputProps.onSend).not.toHaveBeenCalled();
    });
    it('keeps the interrupt button usable during sending without allowing another send', () => {
        const inputProps = { ...props(), sending: true, onCancel: vi.fn() };
        render(<ChatComposer {...inputProps} imageEnabled />);
        fireEvent.click(screen.getByRole('button', { name: '전송 요청 중단' }));
        expect(inputProps.onCancel).toHaveBeenCalledOnce();
        expect(screen.getByLabelText('첨부할 사진 선택')).toBeDisabled();
        expect(tools()).toBeDisabled();
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
        expect(inputProps.onSend).not.toHaveBeenCalled();
    });
    it('restarts only with the explicit restart button and restores sending for a new draft', () => {
        const inputProps = { ...props(), onRestart: vi.fn(), onCancel: vi.fn(), cancelText: '답변 중지' };
        const view = render(<ChatComposer {...inputProps} value="" />);
        const input = screen.getByRole('textbox');
        const action = screen.getByRole('button', { name: '답변 이어서 받기' });
        fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(inputProps.onRestart).not.toHaveBeenCalled();
        expect(inputProps.onSend).not.toHaveBeenCalled();
        fireEvent.click(action);
        expect(inputProps.onRestart).toHaveBeenCalledOnce();
        view.rerender(<ChatComposer {...inputProps} value="다른 질문" />);
        expect(action).toHaveAccessibleName('보내기');
        fireEvent.click(action);
        expect(inputProps.onSend).toHaveBeenCalledOnce();
        view.rerender(<ChatComposer {...inputProps} value="" sending />);
        expect(action).toHaveAccessibleName('답변 중지');
        fireEvent.click(action);
        expect(inputProps.onCancel).toHaveBeenCalledOnce();
        expect(inputProps.onRestart).toHaveBeenCalledOnce();
    });
    it('uses the shared spinner when a sending request cannot be interrupted', () => {
        const inputProps = { ...props(), sending: true };
        render(<ChatComposer {...inputProps} />);
        const send = screen.getByRole('button', { name: '보내는 중' });
        expect(send).toBeDisabled();
        expect(send.querySelector('.reserve-arc-spinner')).not.toBeNull();
        fireEvent.click(send);
        expect(inputProps.onSend).not.toHaveBeenCalled();
    });

    it('uses the same expanding surface and attachment menu with a comment photo picker', async () => {
        const photos = vi.fn();
        const inputProps = { ...props(), imageEnabled: true, onFilesChange: photos,
            attachmentOptions: { accept: 'image/png', maxBytes: 1024 } };
        const view = render(<ChatComposer {...inputProps} />);
        const input = screen.getByRole('textbox');
        const composer = input.closest('.reserve-chat-composer');
        expect(composer).not.toHaveAttribute('data-expanded');
        const picker = screen.getByLabelText('첨부할 사진 선택');
        expect(picker).toHaveAttribute('accept', 'image/png');
        const openPicker = vi.spyOn(picker, 'click').mockImplementation(() => {});
        fireEvent.click(tools());
        fireEvent.click(await screen.findByRole('menuitem', { name: '사진 선택' }));
        expect(openPicker).toHaveBeenCalledOnce();
        const photo = new File(['photo'], 'comment.png', { type: 'image/png' });
        fireEvent.change(picker, { target: { files: [photo] } });
        expect(photos).toHaveBeenCalledWith([photo]);
        view.rerender(<ChatComposer {...inputProps} hasAttachments attachments={<div>사진 미리보기</div>} />);
        expect(composer).toHaveAttribute('data-expanded');
        expect(composer).toHaveTextContent('사진 미리보기');
        expect(screen.getByRole('textbox')).toBe(input);
        expect(input).toHaveValue('안녕하세요');
    });
});
