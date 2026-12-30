import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useChatThread from '../useChatThread';
import useAuthStore from '../../store/useAuthStore';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

describe('chat response ownership', () => {
    it('같은 진입에서 다시 실행한 효과는 읽음 요청을 한 번만 보내고 실제 재입장은 다시 조회해요', async () => {
        const first = deferred();
        const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ roomId: 7, messages: [] });
        const onLoaded = vi.fn();
        const poll = vi.fn().mockResolvedValue([]);
        const hook = renderHook(({ threadKey }) => useChatThread({ threadKey, myRole: 'MEMBER', load, poll, onLoaded }),
            { wrapper: StrictMode, initialProps: { threadKey: 'store:81' } });
        expect(load).toHaveBeenCalledTimes(1);
        await act(async () => first.resolve({ roomId: 7, messages: [] }));
        expect(onLoaded).toHaveBeenCalledTimes(1);
        expect(hook.result.current.roomId).toBe(7);
        hook.rerender({ threadKey: null });
        expect(hook.result.current.thread).toBeNull();
        hook.rerender({ threadKey: 'store:81' });
        await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(2));
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('이전 로그인에서 대기 중인 방 열기 응답은 같은 회원이 재로그인해도 공유하지 않아요', async () => {
        const previous = deferred();
        const load = vi.fn().mockReturnValueOnce(previous.promise).mockResolvedValue({ roomId: 7, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const user = { id: 41, role: 'USER', email: 'user@example.test' };
        useAuthStore.getState().login(user);
        const hook = renderHook(() => useChatThread({ threadKey: 'store:81', myRole: 'MEMBER', load, poll }),
            { wrapper: StrictMode });
        try {
            act(() => useAuthStore.getState().login(user));
            await waitFor(() => expect(hook.result.current.roomId).toBe(7));
            expect(load).toHaveBeenCalledTimes(2);
            await act(async () => previous.resolve({ roomId: 7, messages: [{ id: 1, content: '이전 세션' }] }));
            expect(hook.result.current.messages).toEqual([]);
        } finally {
            hook.unmount();
            useAuthStore.getState().logout();
        }
    });

    it('preserves message/read cursors while removing private contents and never restores them through stale changes', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [
            { id: 2, content: '삭제할 내용', imageUrl: '/api/chat/images/2', canRetract: true, replyToMessageId: 1 },
            { id: 99, content: '최근 메시지' }, { id: 100, hidden: true },
        ] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValueOnce({ messages: [], nextRevision: 0,
            hiddenMessageIds: [2], nextHiddenId: 8 }).mockResolvedValue({ messages: [
            { id: 2, retracted: true, content: '낡은 취소 응답', imageUrl: '/api/chat/images/2' },
        ], nextRevision: 1, hiddenMessageIds: [], nextHiddenId: 8 });
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll,
            send: vi.fn(), pollChanges, pollMs: 60000 }));
        await waitFor(() => expect(hook.result.current.messages[0].hidden).toBe(true));
        expect(hook.result.current.messages.map(message => message.id)).toEqual([2, 99, 100]);
        expect(hook.result.current.messages[0]).toMatchObject({ content: null, imageUrl: null, canRetract: false, replyToMessageId: null });
        await act(async () => window.dispatchEvent(new Event('focus')));
        await waitFor(() => expect(pollChanges).toHaveBeenLastCalledWith(1, 0, 8));
        expect(poll).toHaveBeenLastCalledWith(1, 100);
        expect(hook.result.current.messages[0]).toMatchObject({ hidden: true, content: null, imageUrl: null });
        hook.unmount();
    });

    it('clears omitted private fields in a hide response and rejects history captured before a private cursor change', async () => {
        const pending = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 2, content: '사진 설명', imageUrl: '/api/chat/images/2' }] });
        const pollChanges = vi.fn().mockReturnValue(pending.promise);
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load,
            poll: vi.fn().mockResolvedValue([]), send: vi.fn(), pollChanges, pollMs: 60000 }));
        await waitFor(() => expect(pollChanges).toHaveBeenCalledTimes(1));
        const snapshot = hook.result.current.captureHistory();
        act(() => hook.result.current.updateMessage({ id: 2, hidden: true }));
        expect(hook.result.current.messages[0]).toMatchObject({ hidden: true, content: null, imageUrl: null });
        await act(async () => pending.resolve({ messages: [], hiddenMessageIds: [1], nextHiddenId: 3 }));
        expect(hook.result.current.prepend([{ id: 1, content: '낡은 이전 조회' }], snapshot)).toBe(false);
        hook.unmount();
    });
    it('interrupts the pending request and keeps the same retry identity for an ambiguous delivery', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const onError = vi.fn();
        const send = vi.fn().mockImplementationOnce((_room, _text, _id, _file, { signal }) =>
            new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })))
            .mockResolvedValueOnce({ id: 33, content: '사진', senderRole: 'MEMBER' });
        const file = new File(['photo'], 'photo.png', { type: 'image/png' });
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll, send, onError, cancellable: true }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));
        let request;
        act(() => { request = hook.result.current.send('사진', file); });
        expect(hook.result.current.sending).toBe(true);
        await act(async () => { hook.result.current.cancelSend(); expect(await request).toBe(false); });
        expect(send.mock.calls[0][4].signal.aborted).toBe(true);
        expect(hook.result.current.messages).toEqual([]);
        expect(hook.result.current.sending).toBe(false);
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('서버에 도착했을 수'));
        await act(async () => { expect(await hook.result.current.send('사진', file)).toBe(true); });
        expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
    });

    it('keeps a file acknowledged by polling when its upload response is lost', async () => {
        const response = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockReturnValue(response.promise);
        const onError = vi.fn();
        const file = new File(['내용'], 'note.txt', { type: 'text/plain' });
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll, send, onError, pollMs: 60000 }));
        await waitFor(() => expect(poll).toHaveBeenCalledOnce());
        let request;
        act(() => { request = hook.result.current.sendAttachments('', [file]); });
        expect(hook.result.current.messages[0]).toMatchObject({ pending: true, localAttachment: file });
        const clientMessageId = send.mock.calls[0][2];
        const receipt = { id: 5, senderRole: 'MEMBER', canRetract: true, clientMessageId,
            fileUrl: '/api/chat/files/5', fileName: file.name };
        poll.mockResolvedValueOnce([receipt]);
        await act(async () => window.dispatchEvent(new Event('focus')));
        expect(hook.result.current.messages).toEqual([{ ...receipt, localSendId: clientMessageId }]);
        await act(async () => { response.reject(new Error('response lost')); expect(await request).toBe(1); });
        expect(hook.result.current.messages).toHaveLength(1);
        expect(onError).not.toHaveBeenCalled();
    });

    it('keeps a queued attachment unconfirmed when a different sender echoes its id', async () => {
        const response = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockReturnValue(response.promise);
        const files = ['one', 'two'].map(name => new File([name], name + '.txt', { type: 'text/plain' }));
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'ADMIN', load, poll, send, pollMs: 60000 }));
        await waitFor(() => expect(poll).toHaveBeenCalledOnce());
        let request;
        act(() => { request = hook.result.current.sendAttachments('설명', files); });
        const other = { id: 8, senderRole: 'ADMIN', canRetract: false, clientMessageId: send.mock.calls[0][2] };
        poll.mockResolvedValueOnce([other]);
        await act(async () => window.dispatchEvent(new Event('focus')));
        expect(hook.result.current.messages.slice(1).map(item => item.localAttachment)).toEqual(files);
        await act(async () => { response.resolve(null); expect(await request).toBe(0); });
        expect(hook.result.current.messages).toEqual([other]);
        expect(send).toHaveBeenCalledOnce();
    });

    it.each(['room', 'session'])('stops remaining uploads after a %s change', async change => {
        const revision = useAuthStore.getState().sessionRevision;
        const response = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockReturnValue(response.promise);
        const files = ['one', 'two'].map(name => new File([name], name + '.png', { type: 'image/png' }));
        const hook = renderHook(({ key }) => useChatThread({ threadKey: key, myRole: 'MEMBER', load, poll, send, cancellable: true }),
            { initialProps: { key: 'A' } });
        try {
            await waitFor(() => expect(hook.result.current.roomId).toBe(1));
            let request;
            act(() => { request = hook.result.current.sendAttachments('사진', files); });
            expect(hook.result.current.messages.map(item => item.content)).toEqual(['사진', '']);
            if (change === 'room') hook.rerender({ key: 'B' });
            else act(() => useAuthStore.setState({ sessionRevision: revision + 1 }));
            expect(send.mock.calls[0][4].signal.aborted).toBe(true);
            await act(async () => { response.resolve({ id: 10 }); expect(await request).toBeNull(); });
            expect(send).toHaveBeenCalledOnce();
            expect(hook.result.current.messages).toEqual([]);
            expect(hook.result.current.sending).toBe(false);
        } finally {
            hook.unmount();
            if (change === 'session') useAuthStore.setState({ sessionRevision: revision });
        }
    });

    it('updates old message ids through a separate cursor without appending unseen history or issuing new-message notifications', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 2, content: '원문', replyToMessageId: 1 }, { id: 99, content: '최신' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValueOnce({ messages: [
            { id: 1, retracted: true, content: '취소' }, { id: 2, retracted: true, content: '취소', imageUrl: null },
        ], nextRevision: 9 }).mockResolvedValue({ messages: [], nextRevision: 9 });
        const onPolled = vi.fn(), onChanged = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll, send: vi.fn(), pollChanges, onPolled, onChanged, pollMs: 60000 }));
        await waitFor(() => expect(hook.result.current.messages[0].retracted).toBe(true));
        expect(hook.result.current.messages[0].replyToMessageId).toBeNull();
        expect(hook.result.current.messages.map(message => message.id)).toEqual([2, 99]);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        await waitFor(() => expect(pollChanges).toHaveBeenLastCalledWith(1, 9, 0));
        expect(poll).toHaveBeenLastCalledWith(1, 99);
        expect(onPolled).not.toHaveBeenCalled();
        expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it('does not apply a stale retraction to a newly opened room', async () => {
        const delayed = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 2, content: '원문' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockReturnValueOnce(delayed.promise).mockResolvedValue({ messages: [], nextRevision: 0 });
        const onChanged = vi.fn();
        const hook = renderHook(({ key }) => useChatThread({ threadKey: key, myRole: 'MEMBER', load, poll, send: vi.fn(), pollChanges, onChanged }), { initialProps: { key: 'A' } });
        await waitFor(() => expect(pollChanges).toHaveBeenCalledTimes(1));
        hook.rerender({ key: 'B' });
        await waitFor(() => expect(pollChanges).toHaveBeenCalledTimes(2));
        await act(async () => { delayed.resolve({ messages: [{ id: 2, retracted: true }], nextRevision: 1 }); });
        expect(hook.result.current.messages).toEqual([{ id: 2, content: '원문' }]);
        expect(onChanged).not.toHaveBeenCalled();
    });

    it('sends photo-only messages and reuses their retry id without double insertion', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockRejectedValueOnce(new Error('response lost'))
            .mockResolvedValueOnce({ id: 33, content: '', imageUrl: '/api/chat/images/33' });
        const file = new File(['photo'], 'photo.png', { type: 'image/png' });
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll, send }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));
        await act(async () => { expect(await hook.result.current.send('', file)).toBe(false); });
        await act(async () => { expect(await hook.result.current.send('', file)).toBe(true); });
        expect(send.mock.calls[0]).toEqual([1, '', expect.any(String), file]);
        expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
        expect(hook.result.current.messages).toEqual([{
            id: 33, content: '', imageUrl: '/api/chat/images/33', localSendId: send.mock.calls[0][2],
        }]);
    });
    for (const outcome of ['success', 'failure']) {
        it(`ignores old room ${outcome} after A to B to A without restoring a draft`, async () => {
            const pending = deferred();
            const onSent = vi.fn(), onError = vi.fn();
            const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
            const poll = vi.fn().mockResolvedValue([]);
            const send = vi.fn().mockReturnValue(pending.promise);
            const hook = renderHook(({ key }) => useChatThread({
                threadKey: key, myRole: 'ADMIN', load, poll, send, onSent, onError,
            }), { initialProps: { key: 'A' } });
            await waitFor(() => expect(hook.result.current.roomId).toBe(1));
            let result;
            act(() => { result = hook.result.current.send('old draft'); });
            expect(hook.result.current.sending).toBe(true);
            hook.rerender({ key: 'B' });
            await waitFor(() => expect(hook.result.current.roomId).toBe(1));
            hook.rerender({ key: 'A' });
            await waitFor(() => expect(hook.result.current.roomId).toBe(1));
            await act(async () => {
                if (outcome === 'success') pending.resolve({ id: 10, content: 'old draft' });
                else pending.reject(new Error('late failure'));
                expect(await result).toBeNull();
            });
            expect(hook.result.current.messages).toEqual([]);
            expect(hook.result.current.sending).toBe(false);
            expect(onSent).not.toHaveBeenCalled();
            expect(onError).not.toHaveBeenCalled();
        });
    }
    it('blocks duplicate sends in the same tick and understands normalized 429', async () => {
        const pending = deferred();
        const onError = vi.fn();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockReturnValue(pending.promise);
        const hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'ADMIN', load, poll, send, onError }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));
        let first, second;
        act(() => { first = hook.result.current.send('first'); second = hook.result.current.send('second'); });
        expect(await second).toBe(false);
        await act(async () => { pending.reject({ status: 429 }); expect(await first).toBe(false); });
        expect(send).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith('조금 천천히 보내주세요.');
    });

    it('reuses the client message id when an ambiguous failure is retried', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn()
            .mockRejectedValueOnce(new Error('response lost'))
            .mockResolvedValueOnce({ id: 12, content: '같은 내용', senderRole: 'MEMBER' });
        const hook = renderHook(() => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, send,
        }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));

        await act(async () => { expect(await hook.result.current.send('같은 내용')).toBe(false); });
        await act(async () => { expect(await hook.result.current.send('같은 내용')).toBe(true); });

        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[0][2]).toBeTruthy();
        expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
    });
});

describe('chat retraction delta boundaries', () => {
    it('orders retractions after new messages and keeps their cursor across callback changes and failed batches', async () => {
        const firstMessages = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 50 }] });
        const poll = vi.fn().mockReturnValueOnce(firstMessages.promise).mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValueOnce({
            messages: [{ id: 51, retracted: true, content: '취소', imageUrl: null }], nextRevision: 100, hasMore: true,
        }).mockRejectedValueOnce(new Error('retry retractions'))
            .mockResolvedValue({ messages: [], nextRevision: 101, hasMore: false });
        const onChanged = vi.fn();
        const hook = renderHook(({ changed }) => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, send: vi.fn(), pollChanges, onChanged: changed, pollMs: 60000,
        }), { initialProps: { changed: onChanged } });
        await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
        expect(pollChanges).not.toHaveBeenCalled();
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenCalledTimes(1);
        await act(async () => { firstMessages.resolve([{ id: 51, content: '원문', imageUrl: '/image/51' }]); });
        await waitFor(() => expect(hook.result.current.messages[1].retracted).toBe(true));
        expect(pollChanges).toHaveBeenCalledWith(1, 0, 0);
        expect(hook.result.current.messages[1]).toMatchObject({ content: '취소', imageUrl: null });

        const replacement = vi.fn();
        hook.rerender({ changed: replacement });
        await waitFor(() => expect(pollChanges).toHaveBeenCalledTimes(2));
        expect(pollChanges).toHaveBeenLastCalledWith(1, 100, 0);
        vi.useFakeTimers();
        try {
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(pollChanges).toHaveBeenCalledTimes(2);
            await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
            expect(pollChanges).toHaveBeenLastCalledWith(1, 100, 0);
            expect(poll).toHaveBeenLastCalledWith(1, 51);
            poll.mockRejectedValueOnce(new Error('message polling failed'));
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(pollChanges).toHaveBeenCalledTimes(3);
            await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
            expect(pollChanges).toHaveBeenLastCalledWith(1, 101, 0);
        } finally {
            hook.unmount();
            vi.useRealTimers();
        }
        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(replacement).not.toHaveBeenCalled();
    });

    it.each(['hidden', 'superseded'])('does not start a retraction request from a %s message polling cycle', async boundary => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        const oldMessages = deferred(), currentMessages = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 1 }] });
        const poll = vi.fn().mockReturnValueOnce(oldMessages.promise);
        const pollChanges = vi.fn().mockResolvedValue({ messages: [], nextRevision: 0 });
        const changed = vi.fn();
        const hook = renderHook(({ callback }) => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, pollChanges, send: vi.fn(), onChanged: callback, pollMs: 60000,
        }), { initialProps: { callback: changed } });
        try {
            await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
            if (boundary === 'hidden') {
                visibility.mockReturnValue('hidden');
                poll.mockResolvedValue([]);
            } else {
                poll.mockReturnValueOnce(currentMessages.promise);
                hook.rerender({ callback: vi.fn() });
                expect(poll).toHaveBeenCalledTimes(1);
            }
            await act(async () => { oldMessages.resolve([{ id: 99, content: '이전 조회' }]); });
            expect(pollChanges).not.toHaveBeenCalled();
            if (boundary === 'hidden') {
                visibility.mockReturnValue('visible');
                await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
                expect(poll).toHaveBeenLastCalledWith(1, 99);
            } else {
                expect(poll).toHaveBeenCalledTimes(2);
                expect(hook.result.current.messages).toEqual([{ id: 1 }]);
                await act(async () => { currentMessages.resolve([{ id: 2 }]); });
                expect(hook.result.current.messages).toEqual([{ id: 1 }, { id: 2 }]);
            }
            await waitFor(() => expect(pollChanges).toHaveBeenCalledExactlyOnceWith(1, 0, 0));
        } finally {
            hook.unmount();
            visibility.mockRestore();
        }
    });

    it('retries a superseded pending retraction without applying its response or advancing the cursor', async () => {
        const previousChanges = deferred(), nextChanges = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 2, content: '원문' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockReturnValueOnce(previousChanges.promise).mockReturnValueOnce(nextChanges.promise);
        const firstChanged = vi.fn(), currentChanged = vi.fn();
        const hook = renderHook(({ changed }) => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, pollChanges, send: vi.fn(), onChanged: changed, pollMs: 60000,
        }), { initialProps: { changed: firstChanged } });
        await waitFor(() => expect(pollChanges).toHaveBeenCalledTimes(1));
        hook.rerender({ changed: currentChanged });
        expect(poll).toHaveBeenCalledTimes(1);
        await act(async () => { previousChanges.resolve({ messages: [{ id: 2, retracted: true }], nextRevision: 7 }); });
        expect(hook.result.current.messages).toEqual([{ id: 2, content: '원문' }]);
        expect(firstChanged).not.toHaveBeenCalled();
        expect(poll).toHaveBeenCalledTimes(2);
        expect(pollChanges).toHaveBeenCalledTimes(2);
        expect(pollChanges).toHaveBeenLastCalledWith(1, 0, 0);
        await act(async () => { nextChanges.resolve({ messages: [{ id: 2, retracted: true, content: '취소' }], nextRevision: 7 }); });
        expect(hook.result.current.messages[0]).toMatchObject({ retracted: true, content: '취소' });
        expect(currentChanged).toHaveBeenCalledTimes(1);
    });

    it('rejects delayed history after a retraction or same-room reload and accepts a fresh retry without caching unseen ids', async () => {
        const firstMessages = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 20 }] });
        const poll = vi.fn().mockReturnValueOnce(firstMessages.promise).mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValue({
            messages: [{ id: 2, retracted: true, content: '취소', imageUrl: null }], nextRevision: 7,
        });
        const onChanged = vi.fn();
        const hook = renderHook(() => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, pollChanges, send: vi.fn(), onChanged, pollMs: 60000,
        }));
        await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
        const previousHistory = hook.result.current.captureHistory();
        await act(async () => { firstMessages.resolve([]); });
        await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
        expect(hook.result.current.messages).toEqual([{ id: 20 }]);
        act(() => expect(hook.result.current.prepend([{ id: 2, content: '원문', imageUrl: '/image/2' }], previousHistory)).toBe(false));
        expect(hook.result.current.messages).toEqual([{ id: 20 }]);
        const currentHistory = hook.result.current.captureHistory();
        act(() => expect(hook.result.current.prepend([{ id: 2, retracted: true, content: '취소', imageUrl: null }], currentHistory)).toBe(true));
        expect(hook.result.current.messages).toEqual([{ id: 2, retracted: true, content: '취소', imageUrl: null }, { id: 20 }]);
        act(() => expect(hook.result.current.prepend([{ id: 1 }])).toBe(true));
        expect(hook.result.current.messages[0]).toEqual({ id: 1 });

        act(() => hook.result.current.reload());
        expect(hook.result.current.captureHistory()).toBeNull();
        act(() => expect(hook.result.current.prepend([{ id: 3 }], currentHistory)).toBe(false));
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        act(() => expect(hook.result.current.prepend([{ id: 3 }], currentHistory)).toBe(false));
        expect(hook.result.current.messages).toEqual([{ id: 20 }]);
    });
});

describe('chat pending read notifications', () => {
    it('replays a deferred final empty batch after async rejection and hidden focus without notifying every empty poll', async () => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        const now = vi.spyOn(Date, 'now');
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const batch = Array.from({ length: 50 }, (_, index) => ({ id: index + 1 }));
        const poll = vi.fn().mockResolvedValueOnce(batch).mockResolvedValue([]);
        let readAcknowledgement = deferred();
        const onPolled = vi.fn(async (_room, _fresh, { caughtUp }) => {
            if (!caughtUp || !document.hasFocus()) return false;
            return readAcknowledgement.promise;
        });
        const hook = renderHook(() => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, send: vi.fn(), onPolled, pollMs: 60000,
        }));
        try {
            await waitFor(() => expect(onPolled).toHaveBeenCalledWith(1, batch, { caughtUp: false, readThroughId: 50 }));
            focus.mockReturnValue(false);
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(onPolled).toHaveBeenLastCalledWith(1, [], { caughtUp: true, readThroughId: 50 });
            expect(onPolled).toHaveBeenCalledTimes(2);
            poll.mockRejectedValueOnce(new Error('retry polling before acknowledging'));
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(onPolled).toHaveBeenCalledTimes(2);
            visibility.mockReturnValue('hidden');
            focus.mockReturnValue(true);
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(poll).toHaveBeenCalledTimes(3);
            visibility.mockReturnValue('visible');
            now.mockReturnValue(Date.now() + 60_000);
            await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
            expect(poll).toHaveBeenLastCalledWith(1, 50);
            expect(onPolled).toHaveBeenLastCalledWith(1, [], { caughtUp: true, readThroughId: 50 });
            expect(onPolled).toHaveBeenCalledTimes(3);
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(poll).toHaveBeenCalledTimes(4);
            await act(async () => { readAcknowledgement.reject(new Error('read acknowledgement failed')); });
            readAcknowledgement = deferred();
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(onPolled).toHaveBeenCalledTimes(4);
            expect(onPolled).toHaveBeenLastCalledWith(1, [], { caughtUp: true, readThroughId: 50 });
            await act(async () => { readAcknowledgement.resolve(true); });
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            expect(onPolled).toHaveBeenCalledTimes(4);
        } finally {
            hook.unmount();
            now.mockRestore();
            focus.mockRestore();
            visibility.mockRestore();
        }
    });

    it('keeps deferred notifications across callback changes and clears them after acknowledgement or reload', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 1 }] });
        const poll = vi.fn().mockResolvedValueOnce([{ id: 2 }]).mockResolvedValue([]);
        const deferredDecision = deferred(), acknowledged = deferred();
        const original = vi.fn().mockReturnValue(deferredDecision.promise);
        const replacement = vi.fn().mockReturnValueOnce(acknowledged.promise).mockResolvedValue(false);
        const hook = renderHook(({ callback }) => useChatThread({
            threadKey: 'A', myRole: 'MEMBER', load, poll, send: vi.fn(), onPolled: callback, pollMs: 60000,
        }), { initialProps: { callback: original } });
        await waitFor(() => expect(original).toHaveBeenCalledWith(1, [{ id: 2 }], { caughtUp: true, readThroughId: 2 }));
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenCalledTimes(1);
        await act(async () => { deferredDecision.resolve(false); });
        hook.rerender({ callback: replacement });
        await waitFor(() => expect(replacement).toHaveBeenCalledWith(1, [], { caughtUp: true, readThroughId: 2 }));
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenCalledTimes(2);
        await act(async () => { acknowledged.resolve(true); });
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(replacement).toHaveBeenCalledTimes(1);
        poll.mockResolvedValueOnce([{ id: 3 }]);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(replacement).toHaveBeenLastCalledWith(1, [{ id: 3 }], { caughtUp: true, readThroughId: 3 });
        expect(replacement).toHaveBeenCalledTimes(2);
        load.mockResolvedValueOnce({ roomId: 1, messages: [{ id: 20 }] });
        act(() => hook.result.current.reload());
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenLastCalledWith(1, 20);
        expect(replacement).toHaveBeenCalledTimes(2);
    });
});

describe('chat initial-load and same-room retry boundaries', () => {
    it('keeps the polling cursor behind send responses until every bounded batch has been received', async () => {
        const firstBatch = deferred();
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [{ id: 50, content: '기존 내역' }] });
        const poll = vi.fn().mockReturnValueOnce(firstBatch.promise)
            .mockRejectedValueOnce(new Error('retry this batch'))
            .mockResolvedValueOnce([{ id: 101, content: '다음 배치' }])
            .mockResolvedValueOnce([{ id: 200, content: '내 답변' }]);
        const send = vi.fn().mockResolvedValue({ id: 200, content: '내 답변' });
        const onPolled = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send, onPolled, pollMs: 60000 }));
        await waitFor(() => expect(poll).toHaveBeenCalledWith(1, 50));
        await act(async () => { expect(await hook.result.current.send('내 답변')).toBe(true); });
        await act(async () => { firstBatch.resolve(Array.from({ length: 50 }, (_, index) => ({ id: 51 + index }))); });
        expect(hook.result.current.messages.map(message => message.id)).toEqual([
            ...Array.from({ length: 51 }, (_, index) => 50 + index), 200,
        ]);
        expect(onPolled).toHaveBeenLastCalledWith(1, expect.any(Array), { caughtUp: false, readThroughId: 100 });

        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenLastCalledWith(1, 100);
        expect(onPolled).toHaveBeenCalledTimes(1);
        const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
        try { await act(async () => { window.dispatchEvent(new Event('focus')); }); }
        finally { now.mockRestore(); }
        expect(poll).toHaveBeenLastCalledWith(1, 100);
        expect(hook.result.current.messages.at(-2).id).toBe(101);
        expect(onPolled).toHaveBeenLastCalledWith(1, [{ id: 101, content: '다음 배치' }], { caughtUp: true, readThroughId: 101 });
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenLastCalledWith(1, 101);
        expect(hook.result.current.messages.filter(message => message.id === 200)).toHaveLength(1);
    });

    it('completes reading through the empty batch after receiving exactly 50 new messages', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const batch = Array.from({ length: 50 }, (_, index) => ({ id: index + 1 }));
        const poll = vi.fn().mockResolvedValueOnce(batch).mockResolvedValue([]);
        const onPolled = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send: vi.fn(), onPolled, pollMs: 60000 }));
        await waitFor(() => expect(onPolled).toHaveBeenCalledWith(1, batch, { caughtUp: false, readThroughId: 50 }));
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(poll).toHaveBeenLastCalledWith(1, 50);
        expect(onPolled).toHaveBeenLastCalledWith(1, [], { caughtUp: true, readThroughId: 50 });
        expect(hook.result.current.messages).toEqual(batch);
    });

    it('does not poll or send while the first load is pending or after that load fails', async () => {
        const initial = deferred();
        const load = vi.fn().mockReturnValue(initial.promise);
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockResolvedValue({ id: 1 });
        const onLoaded = vi.fn();
        const onError = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send, onLoaded, onError }));
        expect(hook.result.current.loading).toBe(true);
        await act(async () => { expect(await hook.result.current.send('첫 문의')).toBe(false); });
        await act(async () => { initial.reject(new Error('initial load failed')); });
        expect(hook.result.current.loading).toBe(false);
        expect(hook.result.current.loadError).toBe(true);
        expect(hook.result.current.roomId).toBeNull();
        expect(hook.result.current.messages).toEqual([]);
        await act(async () => { expect(await hook.result.current.send('첫 문의')).toBe(false); });
        expect(send).not.toHaveBeenCalled();
        expect(poll).not.toHaveBeenCalled();
        expect(onLoaded).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledExactlyOnceWith('대화를 불러오지 못했어요.');
    });

    it('pauses polling and sending during a same-room reload and keeps them paused after a failed reload', async () => {
        const reloaded = deferred();
        const load = vi.fn().mockResolvedValueOnce({ roomId: 1, messages: [{ id: 1, content: '기존 내역' }] }).mockReturnValueOnce(reloaded.promise);
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockResolvedValue({ id: 10 });
        const onPolled = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send, onPolled, pollMs: 60000 }));
        await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
        act(() => hook.result.current.reload());
        expect(hook.result.current.loading).toBe(true);
        act(() => window.dispatchEvent(new Event('focus')));
        await act(async () => { expect(await hook.result.current.send('재조회 중 입력')).toBe(false); });
        expect(poll).toHaveBeenCalledTimes(1);
        await act(async () => { reloaded.reject(new Error('reload failed')); });
        expect(hook.result.current.loadError).toBe(true);
        act(() => window.dispatchEvent(new Event('focus')));
        await act(async () => { expect(await hook.result.current.send('재조회 실패 중 입력')).toBe(false); });
        expect(poll).toHaveBeenCalledTimes(1);
        expect(send).not.toHaveBeenCalled();
        expect(onPolled).not.toHaveBeenCalled();
    });

    it.each(['before', 'after'])('ignores an old polling response arriving %s the successful same-room reload without invoking the read callback', async timing => {
        const oldPoll = deferred();
        const reloaded = deferred();
        const load = vi.fn().mockResolvedValueOnce({ roomId: 1, messages: [{ id: 1, content: '이전 내역' }] }).mockReturnValueOnce(reloaded.promise);
        const poll = vi.fn().mockReturnValueOnce(oldPoll.promise).mockResolvedValue([]);
        const onPolled = vi.fn();
        const onLoaded = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send: vi.fn(), onPolled, onLoaded, pollMs: 60000 }));
        await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
        act(() => hook.result.current.reload());
        const finishOld = async () => { oldPoll.resolve([{ id: 99, content: '늦은 이전 폴링' }]); await oldPoll.promise; };
        if (timing === 'before') await act(finishOld);
        expect(onPolled).not.toHaveBeenCalled();
        await act(async () => { reloaded.resolve({ roomId: 1, messages: [{ id: 20, content: '새 조회 내역' }] }); });
        if (timing === 'after') await act(finishOld);
        expect(hook.result.current.messages).toEqual([{ id: 20, content: '새 조회 내역' }]);
        expect(onLoaded).toHaveBeenCalledTimes(2);
        expect(onPolled).not.toHaveBeenCalled();
        expect(poll).toHaveBeenLastCalledWith(1, 20);
    });

    it.each(['success', 'failure'])('ignores the superseded initial-load %s after an explicit same-room retry succeeds', async outcome => {
        const initial = deferred();
        const load = vi.fn().mockReturnValueOnce(initial.promise).mockResolvedValueOnce({ roomId: 2, messages: [{ id: 20, content: '재조회 성공' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const onLoaded = vi.fn();
        const onError = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send: vi.fn(), onLoaded, onError, pollMs: 60000 }));
        act(() => hook.result.current.reload());
        await waitFor(() => expect(hook.result.current.roomId).toBe(2));
        await act(async () => {
            if (outcome === 'success') initial.resolve({ roomId: 1, messages: [{ id: 1, content: '늦은 최초 조회' }] });
            else initial.reject(new Error('late initial failure'));
        });
        expect(hook.result.current.messages).toEqual([{ id: 20, content: '재조회 성공' }]);
        expect(hook.result.current.loadError).toBe(false);
        expect(onLoaded).toHaveBeenCalledTimes(1);
        expect(onError).not.toHaveBeenCalled();
    });

    it.each(['success', 'failure'])('ignores a superseded send %s after a same-room reload without restoring an old draft', async outcome => {
        const pendingSend = deferred();
        const load = vi.fn().mockResolvedValueOnce({ roomId: 1, messages: [] }).mockResolvedValueOnce({ roomId: 1, messages: [{ id: 20, content: '새 조회 내역' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockReturnValue(pendingSend.promise);
        const onSent = vi.fn();
        const onError = vi.fn();
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send, onSent, onError, pollMs: 60000 }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));
        let result;
        act(() => { result = hook.result.current.send('이전 입력'); hook.result.current.reload(); });
        await waitFor(() => expect(hook.result.current.messages).toEqual([{ id: 20, content: '새 조회 내역' }]));
        await act(async () => {
            if (outcome === 'success') pendingSend.resolve({ id: 10, content: '이전 입력' });
            else pendingSend.reject(new Error('late send failure'));
            expect(await result).toBeNull();
        });
        expect(hook.result.current.messages).toEqual([{ id: 20, content: '새 조회 내역' }]);
        expect(hook.result.current.sending).toBe(false);
        expect(onSent).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });

    it('keeps the retry message identity across a same-room reload after an ambiguous send failure', async () => {
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const send = vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ id: 12, content: '같은 문의', senderRole: 'MEMBER' });
        const hook = renderHook(() => useChatThread({ threadKey: 'support', myRole: 'MEMBER', load, poll, send, pollMs: 60000 }));
        await waitFor(() => expect(hook.result.current.roomId).toBe(1));
        await act(async () => { expect(await hook.result.current.send('같은 문의')).toBe(false); });
        act(() => hook.result.current.reload());
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { expect(await hook.result.current.send('같은 문의')).toBe(true); });
        expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
    });
    it('pauses both polling cursors while hidden and refreshes immediately when visible', async () => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValue({ messages: [], nextRevision: 0 });
        vi.useFakeTimers();
        let hook;
        try {
            await act(async () => {
                hook = renderHook(() => useChatThread({ threadKey: 'A', myRole: 'MEMBER', load, poll, pollChanges, send: vi.fn() }));
            });
            expect(poll).toHaveBeenCalledTimes(1);
            expect(pollChanges).toHaveBeenCalledTimes(1);
            visibility.mockReturnValue('hidden');
            await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
            expect(poll).toHaveBeenCalledTimes(1);
            expect(pollChanges).toHaveBeenCalledTimes(1);
            visibility.mockReturnValue('visible');
            await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
            expect(poll).toHaveBeenCalledTimes(2);
            expect(pollChanges).toHaveBeenCalledTimes(2);
        } finally {
            hook?.unmount();
            vi.useRealTimers();
            visibility.mockRestore();
        }
    });

    it('honors server backoff across wake events and recovers both cursors after a transient failure', async () => {
        vi.useFakeTimers();
        const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        const load = vi.fn().mockResolvedValue({ roomId: 8, messages: [{ id: 9 }] });
        const poll = vi.fn().mockRejectedValueOnce({ status: 429, retryAfterSeconds: 90 })
            .mockRejectedValueOnce({ status: 503 }).mockResolvedValue([{ id: 10 }]);
        const pollChanges = vi.fn().mockResolvedValue({ messages: [] });
        let hook;
        try {
            await act(async () => { hook = renderHook(() => useChatThread({ threadKey: 'A', load, poll, pollChanges })); });
            await act(async () => {
                window.dispatchEvent(new Event('focus'));
                window.dispatchEvent(new Event('online'));
                await vi.advanceTimersByTimeAsync(89_999);
            });
            expect(poll).toHaveBeenCalledTimes(1);
            expect(pollChanges).not.toHaveBeenCalled();
            await act(async () => { await vi.advanceTimersByTimeAsync(1); });
            expect(poll).toHaveBeenCalledTimes(2);
            await act(async () => { await vi.advanceTimersByTimeAsync(15_999); });
            expect(pollChanges).not.toHaveBeenCalled();
            await act(async () => { await vi.advanceTimersByTimeAsync(1); });
            expect(poll).toHaveBeenLastCalledWith(8, 9);
            expect(pollChanges).toHaveBeenCalledExactlyOnceWith(8, 0, 0);
            expect(hook.result.current.messages.map(message => message.id)).toEqual([9, 10]);
        } finally { hook?.unmount(); focus.mockRestore(); vi.useRealTimers(); }
    });

    it.each([401, 403, 404, 410])('clears a denied thread and suppresses both reads until explicit reload (%i)', async status => {
        vi.useFakeTimers();
        const load = vi.fn().mockResolvedValue({ roomId: 8, messages: [{ id: 9, content: 'private' }] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockRejectedValueOnce({ status }).mockResolvedValue({ messages: [] });
        let hook;
        try {
            await act(async () => {
                hook = renderHook(({ onLoaded }) => useChatThread({ threadKey: 'A', load, poll, pollChanges, onLoaded }),
                    { initialProps: { onLoaded: vi.fn() } });
            });
            expect(hook.result.current).toMatchObject({ loadError: true, roomId: null, messages: [], thread: null });
            hook.rerender({ onLoaded: vi.fn() });
            await act(async () => { window.dispatchEvent(new Event('focus')); await vi.advanceTimersByTimeAsync(300_000); });
            expect(load).toHaveBeenCalledTimes(1);
            expect(poll).toHaveBeenCalledTimes(1);
            expect(pollChanges).toHaveBeenCalledTimes(1);
            await act(async () => { hook.result.current.reload(); });
            expect(load).toHaveBeenCalledTimes(2);
            expect(hook.result.current).toMatchObject({ roomId: 8, loadError: false, messages: [{ id: 9 }] });
        } finally { hook?.unmount(); vi.useRealTimers(); }
    });

    it('slows quiet and unfocused windows, pauses offline, and picks up new activity on return', async () => {
        vi.useFakeTimers();
        const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        const load = vi.fn().mockResolvedValue({ roomId: 1, messages: [] });
        const poll = vi.fn().mockResolvedValue([]);
        const pollChanges = vi.fn().mockResolvedValue({});
        let hook;
        try {
            await act(async () => { hook = renderHook(() => useChatThread({ threadKey: 'A', load, poll, pollChanges })); });
            await act(async () => { await vi.advanceTimersByTimeAsync(23_999); });
            expect(poll).toHaveBeenCalledTimes(2);
            await act(async () => { await vi.advanceTimersByTimeAsync(1); });
            expect(poll).toHaveBeenCalledTimes(3);
            focus.mockReturnValue(false);
            await act(async () => { window.dispatchEvent(new Event('blur')); await vi.advanceTimersByTimeAsync(29_999); });
            expect(pollChanges).toHaveBeenCalledTimes(3);
            await act(async () => { await vi.advanceTimersByTimeAsync(1); });
            expect(pollChanges).toHaveBeenCalledTimes(4);
            online.mockReturnValue(false);
            await act(async () => { window.dispatchEvent(new Event('offline')); await vi.advanceTimersByTimeAsync(90_000); });
            expect(poll).toHaveBeenCalledTimes(4);
            online.mockReturnValue(true);
            focus.mockReturnValue(true);
            poll.mockResolvedValueOnce([{ id: 5 }]);
            await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(4000); });
            expect(poll).toHaveBeenCalledTimes(6);
            expect(poll).toHaveBeenLastCalledWith(1, 5);
        } finally { hook?.unmount(); focus.mockRestore(); online.mockRestore(); vi.useRealTimers(); }
    });

    it('opens the same room afresh when the signed-in session changes after access was denied', async () => {
        const revision = useAuthStore.getState().sessionRevision;
        const load = vi.fn().mockResolvedValueOnce({ roomId: 8, messages: [{ id: 1 }] })
            .mockResolvedValueOnce({ roomId: 8, messages: [{ id: 2 }] });
        const poll = vi.fn().mockRejectedValueOnce({ status: 403 }).mockResolvedValue([]);
        const changes = vi.fn().mockResolvedValue({});
        const hook = renderHook(() => useChatThread({ threadKey: 'A', load, poll, pollChanges: changes }));
        try {
            await waitFor(() => expect(hook.result.current.loadError).toBe(true));
            act(() => useAuthStore.setState({ sessionRevision: revision + 1 }));
            await waitFor(() => expect(changes).toHaveBeenCalledExactlyOnceWith(8, 0, 0));
            expect(load).toHaveBeenCalledTimes(2);
            expect(hook.result.current.messages).toEqual([{ id: 2 }]);
        } finally { hook.unmount(); useAuthStore.setState({ sessionRevision: revision }); }
    });

});
