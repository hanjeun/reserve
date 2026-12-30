import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ReservationRowLayout } from './ReservationRow';
import { ReservationSummaryCardLayout } from './ReservationSummaryCard';

const id = '00000000-0000-4000-8000-000000000071';
const image = 'https://cdn.reserve.it.kr/users/1/stores/2/thumbnails/' + id + '.cover-v2.jpg';

function Path() {
    return <output>{useLocation().pathname}</output>;
}

function show(cards, fields = {}) {
    const detail = vi.fn();
    const action = vi.fn();
    const data = { itemKey: 'reservation:1', storeName: '검증 매장', storePublicId: id, imageUrl: image,
        verifiedBusiness: true, onOpenDetail: detail, detailLabel: '예약 상세 보기', statusLabel: '예약 확정',
        reference: 'R-TEST', ...fields };
    const tools = <button type="button" onClick={action}>QR</button>;
    const view = render(<MemoryRouter initialEntries={['/my-reservations']}>
        {cards ? <ReservationSummaryCardLayout {...data} actions={tools}>시간</ReservationSummaryCardLayout>
            : <ReservationRowLayout {...data} tools={tools} isWide={false} summary="결제 완료" metadata="시간" />}
        <Path />
    </MemoryRouter>);
    return { detail, action, ...view };
}

it.each([false, true])('separates store, photo, details and row actions (cards %s)', async cards => {
    const { detail, action, container } = show(cards);
    expect(container.querySelector('button button, button a, a button')).toBeNull();
    expect(container.querySelector('img')).toHaveAttribute('src', image + (cards ? '.768' : '.512'));
    expect(document.querySelector('img[src="' + image + '"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '검증 매장 사진 크게 보기' }));
    expect(await screen.findByLabelText('사진을 불러오는 중')).toBeInTheDocument();
    const original = document.querySelector('.reserve-photo-preview-image img');
    expect(original).toHaveAttribute('src', image);
    fireEvent.load(original);
    expect(screen.queryByLabelText('사진을 불러오는 중')).toBeNull();
    expect(detail).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByText('/my-reservations')).toBeInTheDocument();
});

it.each([false, true])('keeps the public address and original handler targets (cards %s)', cards => {
    const { detail, action } = show(cards);
    const link = screen.getByRole('link', { name: '검증 매장 가게 보기' });
    expect(link).toHaveAttribute('href', '/store/' + id);
    fireEvent.click(screen.getByText('검증 매장'));
    expect(screen.getByText('/store/' + id)).toBeInTheDocument();
    expect(detail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('QR'));
    expect(action).toHaveBeenCalledTimes(1);
    expect(detail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '예약 상세 보기' }));
    expect(detail).toHaveBeenCalledTimes(1);
});

it.each([false, true])('does not link to a private ID or enlarge a placeholder (cards %s)', cards => {
    const { detail } = show(cards, { storePublicId: '42', imageUrl: null });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: /사진 크게/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '예약 상세 보기' }));
    expect(detail).toHaveBeenCalledOnce();
});
