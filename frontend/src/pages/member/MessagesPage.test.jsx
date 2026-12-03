import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MessagesPage from './MessagesPage';
import { requestMessengerRouteClose } from '../../components/chat/messengerRouteTransition';
import useMessengerStore from '../../store/useMessengerStore';
import useAuthStore from '../../store/useAuthStore';
import { createLoadingPresentation, LoadingPresentationContext } from '../../components/layout/loadingPresentation';

const { goBack } = vi.hoisted(() => ({ goBack: vi.fn() }));
vi.mock('../../hooks/useDocumentTitle', () => ({ default: vi.fn() }));
vi.mock('../../hooks/useGoBack', () => ({ default: () => goBack }));
vi.mock('../../components/chat/MessengerContent', () => ({
    default: ({ onClose }) => <div>메시지 본문<button onClick={onClose} aria-label="메시지 닫기" /></div>,
}));

describe('MessagesPage route motion', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
        useMessengerStore.setState({ open: false, view: 'home', activeThread: false });
    });

    it.each([['?directRoomId=55', 'direct'], ['?directRoomId=55&storeId=2', 'support'], ['?directRoomId=0', 'support']])(
        'hands a desktop personal chat link to an authorized panel selection (%s)', async (query, kind) => {
            Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
            useMessengerStore.setState({ selection: { kind: 'support' } });
            render(<MemoryRouter initialEntries={['/messages' + query]}><MessagesPage /></MemoryRouter>);
            await waitFor(() => expect(goBack).toHaveBeenCalledOnce());
            expect(useMessengerStore.getState().open).toBe(true);
            expect(useMessengerStore.getState().selection).toEqual(kind === 'direct' ? { kind, roomId: 55 } : { kind });
        });

    it('closes through the content X using the existing route motion without a second launcher', async () => {
        const { container } = render(
            <MemoryRouter initialEntries={['/messages']}>
                <MessagesPage />
            </MemoryRouter>,
        );
        const page = container.querySelector('.reserve-messages-route');
        expect(page).toHaveClass('is-opening');
        const close = screen.getByRole('button', { name: '메시지 닫기' });
        expect(container.querySelector('.reserve-messenger-launcher-wrap')).toBeNull();
        close.focus();
        expect(close).toHaveFocus();
        fireEvent.click(close);
        fireEvent.click(close);
        expect(page).toHaveClass('is-closing');
        expect(close).not.toHaveFocus();
        expect(page).toHaveAttribute('inert');
        expect(page).not.toHaveAttribute('aria-hidden');
        expect(goBack).not.toHaveBeenCalled();
        fireEvent.animationEnd(page);
        fireEvent.animationEnd(page);
        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    });

    it('uses the same close motion for the shared header back request', () => {
        const { container } = render(
            <MemoryRouter initialEntries={['/messages']}>
                <MessagesPage />
            </MemoryRouter>,
        );
        act(() => expect(requestMessengerRouteClose()).toBe(true));
        const page = container.querySelector('.reserve-messages-route');
        expect(page).toHaveClass('is-closing');
        fireEvent.animationEnd(page);
        return waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    });

    it('plays the close motion and then goes to the requested destination', async () => {
        const { container } = render(
            <MemoryRouter initialEntries={['/messages']}>
                <Routes>
                    <Route path="/messages" element={<MessagesPage />} />
                    <Route path="/" element={<div>home-screen</div>} />
                </Routes>
            </MemoryRouter>,
        );
        act(() => expect(requestMessengerRouteClose('/')).toBe(true));
        const page = container.querySelector('.reserve-messages-route');
        expect(page).toHaveClass('is-closing');
        fireEvent.animationEnd(page);
        expect(await screen.findByText('home-screen')).toBeInTheDocument();
        expect(goBack).not.toHaveBeenCalled();
    });

    it('hands any desktop messages route back to the desktop panel', async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
        const { container } = render(
            <MemoryRouter initialEntries={['/messages']}>
                <MessagesPage />
            </MemoryRouter>,
        );

        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
        expect(useMessengerStore.getState().open).toBe(true);
        expect(container.querySelector('.reserve-messages-route')).toBeNull();
    });

    it('keeps the selected store when a desktop login returns to a store message link', async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
        render(<MemoryRouter initialEntries={['/messages?storeId=42']}><MessagesPage /></MemoryRouter>);
        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
        expect(useMessengerStore.getState().selection).toEqual({ kind: 'store', storeId: 42 });
        expect(useMessengerStore.getState().activeThread).toBe(true);
    });

    it('keeps an opening in progress when the conversation commits a skeleton', () => {
        const presentation = createLoadingPresentation('messages-thread-entry');
        const { container } = render(<MemoryRouter initialEntries={['/messages']}>
            <LoadingPresentationContext.Provider value={presentation}><MessagesPage /></LoadingPresentationContext.Provider>
        </MemoryRouter>);
        const page = container.querySelector('.reserve-messages-route');
        expect(page).toHaveClass('is-opening');
        act(() => presentation.markSkeletonShown());
        expect(container.querySelector('.reserve-messages-route')).toBe(page);
        expect(page).toHaveClass('is-opening');
        fireEvent.click(screen.getByRole('button', { name: '메시지 닫기' }));
        expect(page).toHaveClass('is-closing');
        expect(page).not.toHaveClass('is-opening');
    });

    it('does not restart opacity from zero after a route skeleton and still animates closing', async () => {
        const presentation = createLoadingPresentation('messages-entry');
        presentation.markSkeletonShown();
        const { container } = render(<MemoryRouter initialEntries={['/messages']}>
            <LoadingPresentationContext.Provider value={presentation}><MessagesPage /></LoadingPresentationContext.Provider>
        </MemoryRouter>);
        const page = container.querySelector('.reserve-messages-route');
        expect(page).not.toHaveClass('is-opening');
        fireEvent.click(screen.getByRole('button', { name: '메시지 닫기' }));
        expect(page).toHaveClass('is-closing');
        fireEvent.animationEnd(page);
        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    });

    it('does not open again on a document refresh but retains the explicit close transition', () => {
        const presentation = createLoadingPresentation('restored-messages', { documentEntry: true });
        const { container } = render(<MemoryRouter initialEntries={['/messages']}><LoadingPresentationContext.Provider value={presentation}><MessagesPage /></LoadingPresentationContext.Provider></MemoryRouter>);
        const page = container.querySelector('.reserve-messages-route');
        expect(page).not.toHaveClass('is-opening');
        fireEvent.click(screen.getByRole('button', { name: '메시지 닫기' }));
        expect(page).toHaveClass('is-closing');
    });
    it.each([
        ['kind=support', 'USER', { kind: 'support' }],
        ['ownerRoomId=78', 'BUSINESS', { kind: 'owner', roomId: 78 }],
    ])('hands an authorized existing message target to the desktop panel: %s', async (query, role, selection) => {
        useAuthStore.setState({ user: { id: 7, role }, isLoggedIn: true });
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
        render(<MemoryRouter initialEntries={['/messages?' + query]}><MessagesPage /></MemoryRouter>);
        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
        expect(useMessengerStore.getState().selection).toEqual(selection);
        expect(useMessengerStore.getState().activeThread).toBe(true);
    });

    it('does not select an owner room for a regular member or an ambiguous message URL', async () => {
        useAuthStore.setState({ user: { id: 7, role: 'USER' }, isLoggedIn: true });
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
        render(<MemoryRouter initialEntries={['/messages?ownerRoomId=78&storeId=9']}><MessagesPage /></MemoryRouter>);
        await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
        expect(useMessengerStore.getState().activeThread).toBe(false);
        expect(useMessengerStore.getState().view).toBe('home');
    });

});
