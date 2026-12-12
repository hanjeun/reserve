import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import ReservationNotificationThread, { AnnouncementItem, ReservationNotificationEntry } from './ReservationNotificationThread';
import ReservationNotificationShortcut from './ReservationNotificationShortcut';
import { chatUnreadCounts } from './chatUnread';
import { chatService } from '../../services';
import attachmentService from '../../services/chatService';
import { chatKeys } from '../../hooks/queryKeys';

vi.mock('../../services', () => ({ chatService: {
    getUnread: vi.fn(),
    getReservationNotifications: vi.fn(),
    readReservationNotifications: vi.fn(),
} }));
vi.mock('../common/ImagePreviewPortal', () => ({ default: ({ open, items }) => open
    ? <div role="dialog"><img src={items[0].src} alt="확대 사진" /></div> : null }));

const base = { storeName: '알림 검사 가게', reservationDate: '2030-01-01', reservationTime: '12:00:00',
    createdAt: '2029-12-27T07:00:00Z' };
const queryClients = [];

afterEach(() => {
    queryClients.splice(0).forEach(client => client.clear());
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('reads only the open page, keeps the thread read-only and routes recipients to the correct workspace', async () => {
    chatService.getReservationNotifications.mockImplementation(before => Promise.resolve(before == null ? {
        items: [
            { ...base, id: 7, kind: 'CANCELLED', ownerNotice: true, read: false },
            { ...base, id: 6, kind: 'APPROVED', ownerNotice: false, read: true },
        ], nextBefore: 6,
    } : { items: [{ ...base, id: 3, kind: 'CHANGED', ownerNotice: false, read: false }], nextBefore: null }));
    chatService.readReservationNotifications.mockResolvedValue(1);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClients.push(client);
    const onBack = vi.fn();
    render(<QueryClientProvider client={client}><MemoryRouter>
        <ReservationNotificationThread onBack={onBack} onAnimationEnd={vi.fn()} returningToList={false} />
    </MemoryRouter></QueryClientProvider>);

    expect(await screen.findByText('예약이 취소됐어요.')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: '예약 보기' });
    expect(links[0]).toHaveAttribute('href', '/business?tab=reservations&notification=7');
    expect(links[1]).toHaveAttribute('href', '/my-reservations?notification=6');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await waitFor(() => expect(chatService.readReservationNotifications.mock.calls).toEqual([[[7]]]));

    fireEvent.click(screen.getByRole('button', { name: '이전 알림' }));
    expect(await screen.findByText('예약이 변경됐어요.')).toBeInTheDocument();
    await waitFor(() => expect(chatService.readReservationNotifications.mock.calls).toEqual([[[7]], [[3]]]));
    fireEvent.click(screen.getByRole('button', { name: '대화 목록으로 돌아가기' }));
    expect(onBack).toHaveBeenCalledOnce();
});

it('shows announcement text and each received photo as chat rows and opens the original', async () => {
    const photos = [0, 1].map(position => {
        const url = `/api/chat/notifications/announcements/28/photos/${position}`;
        return { position, url, thumbnailUrl: url + '/thumbnail', width: 600, height: 300 };
    });
    const getImage = vi.spyOn(attachmentService, 'getImage').mockResolvedValue({ blob: new Blob(['photo'], { type: 'image/jpeg' }) });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:announcement');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { this.callback = callback; }
        observe(target) { this.callback([{ target, isIntersecting: true }]); }
        disconnect() {}
    });
    chatService.getReservationNotifications.mockResolvedValue({ items: [], announcements: { items: [
        { id: 28, content: '첫 줄\n둘째 줄', createdAt: base.createdAt, photos, read: false },
    ] } });
    chatService.readReservationNotifications.mockResolvedValue({ changed: 1, unread: 0 });
    const client = new QueryClient();
    queryClients.push(client);
    render(<QueryClientProvider client={client}><MemoryRouter>
        <ReservationNotificationThread onBack={vi.fn()} onAnimationEnd={vi.fn()} returningToList={false} />
    </MemoryRouter></QueryClientProvider>);

    const list = await screen.findByRole('list', { name: '전체 공지' });
    const bubble = list.querySelector('.reserve-chat-message-bubble');
    expect(bubble.closest('.reserve-chat-message-row')).toHaveStyle({ justifyContent: 'flex-start' });
    expect(bubble.textContent).toBe('첫 줄\n둘째 줄');
    const rows = [...list.querySelectorAll('.reserve-chat-attachment-row')];
    expect(rows).toHaveLength(2);
    expect(bubble.closest('.reserve-chat-message-row')).toBe(rows[0]);
    const images = await within(list).findAllByAltText('대화에 첨부한 사진');
    expect(images).toHaveLength(2);
    for (const image of images) {
        expect(image.closest('.reserve-chat-image-message')).toBeInTheDocument();
        expect(image.closest('.reserve-chat-message-bubble')).toBeNull();
        expect(image.closest('.reserve-chat-photo-frame')).toHaveStyle({ width: '112px', height: '56px' });
    }
    expect(rows[0].querySelector('time')).toBeNull();
    expect(rows[1].querySelector('time')).toHaveAttribute('datetime', base.createdAt);
    expect(within(list).queryByRole('button', { name: '메시지 관리' })).toBeNull();
    expect(chatService.readReservationNotifications).toHaveBeenCalledWith([], [28]);
    expect(getImage.mock.calls.map(([url]) => url)).toEqual(photos.map(photo => photo.thumbnailUrl));

    fireEvent.load(images[0]);
    fireEvent.click(within(rows[0]).getByRole('button', { name: '사진 크게 보기' }));
    expect(await screen.findByAltText('확대 사진')).toBeInTheDocument();
    expect(getImage).toHaveBeenLastCalledWith(photos[0].url, expect.any(AbortSignal));
});

it('uses the same received chat row for a picture-only draft and enlarges the local file', async () => {
    const file = new File(['photo'], 'notice.png', { type: 'image/png' });
    const getImage = vi.spyOn(attachmentService, 'getImage');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:draft');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const { container } = render(<ul><AnnouncementItem item={{ id: 'draft', photos: [{ position: 0, localFile: file }] }} /></ul>);

    const image = await screen.findByAltText('대화에 첨부한 사진');
    expect(image.closest('.reserve-chat-attachment-row')).toBeInTheDocument();
    expect(container.querySelector('.reserve-chat-message-bubble, time')).toBeNull();
    fireEvent.load(image);
    fireEvent.click(screen.getByRole('button', { name: '사진 크게 보기' }));
    expect(await screen.findByAltText('확대 사진')).toHaveAttribute('src', 'blob:draft');
    expect(getImage).not.toHaveBeenCalled();
});

function MessageBadgeProbe() {
    const { data } = useQuery({ queryKey: chatKeys.unread(), queryFn: chatService.getUnread, enabled: false });
    const { messages, notifications } = chatUnreadCounts(data);
    return <output aria-label="메시지 버튼 배지">{messages + notifications}</output>;
}

it('removes the same read alert from the row, shortcut and total before another unread fetch', async () => {
    chatService.getReservationNotifications.mockResolvedValue({ items: [
        { ...base, id: 7, kind: 'APPROVED', read: false },
    ] });
    let read;
    chatService.readReservationNotifications.mockImplementation(() => new Promise(resolve => { read = resolve; }));
    const client = new QueryClient();
    queryClients.push(client);
    client.setQueryData(chatKeys.unread(), { messages: 2, notifications: 1 });
    render(<QueryClientProvider client={client}><MemoryRouter>
        <ReservationNotificationEntry buttonRef={{ current: null }} selected pollUnread={false} onSelect={vi.fn()} />
        <ReservationNotificationShortcut buttonRef={{ current: null }} active pollUnread={false} onSelect={vi.fn()} />
        <MessageBadgeProbe />
        <ReservationNotificationThread onBack={vi.fn()} onAnimationEnd={vi.fn()} returningToList={false} />
    </MemoryRouter></QueryClientProvider>);
    expect(screen.getByLabelText('읽지 않은 알림 1개')).toHaveTextContent('1');
    expect(screen.getByLabelText('메시지 버튼 배지')).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: '알림 보기, 읽지 않은 알림 1개' })).toBeInTheDocument();
    await waitFor(() => expect(chatService.readReservationNotifications).toHaveBeenCalledWith([7]));
    read({ changed: 1, unread: 0 });
    await waitFor(() => expect(screen.queryByLabelText('읽지 않은 알림 1개')).not.toBeInTheDocument());
    expect(screen.getByLabelText('메시지 버튼 배지')).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: '알림 보기', exact: true })).toBeInTheDocument();
    expect(chatService.getUnread).not.toHaveBeenCalled();
});
