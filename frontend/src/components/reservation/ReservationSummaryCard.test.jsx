import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import ReservationRow from './ReservationRow';
import ReservationSummaryCard from './ReservationSummaryCard';

const reservation = {
    id: 7,
    storeName: '테스트 가게',
    storeMainImageUrl: '',
    depositAmount: 10000,
    depositPaid: true,
    status: 'CONFIRMED',
    reservationCode: 'R-20260917-ABCD',
    reservationDate: '2026-09-20',
    reservationTime: '14:00:00',
    memberName: '예약자',
    guestCount: 2,
    memberBadges: { verifiedBusiness: true },
    verifiedBusiness: true,
};

describe('ReservationSummaryCard', () => {
    it('uses the shared card action bar and keeps detail and actions as separate targets', async () => {
        const user = userEvent.setup();
        const openDetail = vi.fn();
        const firstAction = vi.fn();
        const secondAction = vi.fn();
        const thirdAction = vi.fn();
        const { container } = render(
            <ReservationSummaryCard
                reservation={reservation}
                showMemberInfo
                onOpenDetail={openDetail}
                actions={[
                    <button key="one" type="button" onClick={firstAction}>완료</button>,
                    <button key="two" type="button" onClick={secondAction}>노쇼</button>,
                    <button key="three" type="button" onClick={thirdAction}>취소</button>,
                ]}
            />,
        );

        expect(container.querySelectorAll('.ant-card-actions > li')).toHaveLength(3);
        expect(container.querySelectorAll('.reserve-reservation-card-action')).toHaveLength(3);
        expect(screen.getByText('예약자')).toBeInTheDocument();
        expect(screen.getByText('10,000원')).toBeInTheDocument();
        const details = container.querySelector('.reserve-reservation-summary-card-details');
        expect(details).toHaveTextContent('R-20260917-ABCD예약자·2명2026-09-20·14:0010,000원');
        expect(details?.children[0]).toHaveClass('reserve-reservation-summary-card-code');
        expect(details?.children[1]).toHaveClass('reserve-reservation-summary-card-party');
        const memberBadge = within(details.children[1]).getByRole('img', { name: '인증 사업자' });
        const badgeGroup = memberBadge.closest('.reserve-identity-badges');
        expect(badgeGroup.parentElement).toHaveClass('reserve-identity-name');
        expect(screen.getByText('예약자').nextElementSibling).toBe(badgeGroup);
        const detail = screen.getByRole('button', { name: '테스트 가게 예약 상세 보기' });
        const heading = container.querySelector('.reserve-reservation-summary-card-heading');
        const storeBadge = within(heading).getByRole('img', { name: '인증 사업자가 운영하는 가게' });
        expect(screen.getByText(reservation.storeName).nextElementSibling).toBe(storeBadge);
        expect(detail).not.toContainElement(storeBadge);
        expect(within(heading).queryByRole('link')).toBeNull();
        expect(screen.queryByRole('button', { name: '테스트 가게 사진 크게 보기' })).toBeNull();
        expect(details?.children[3]).toHaveClass('reserve-reservation-summary-card-price-group');
        expect(details?.children[3].querySelector('strong')).toHaveClass('reserve-reservation-summary-card-price');

        await user.click(detail);
        expect(openDetail).toHaveBeenCalledOnce();

        await user.click(screen.getByRole('button', { name: '완료' }));
        await user.click(screen.getByRole('button', { name: '노쇼' }));
        await user.click(screen.getByRole('button', { name: '취소' }));
        expect(firstAction).toHaveBeenCalledOnce();
        expect(secondAction).toHaveBeenCalledOnce();
        expect(thirdAction).toHaveBeenCalledOnce();
        expect(openDetail).toHaveBeenCalledOnce();
    });
});

it.each([['목록', ReservationRow], ['카드', ReservationSummaryCard]])('%s에서 가게명과 인증 표시는 가게로 이동하고 사진은 원본만 열어요', async (_, Component) => {
    const user = userEvent.setup();
    const openDetail = vi.fn();
    const storePublicId = '00000000-0000-4000-8000-000000000071';
    const storeMainImageUrl = 'https://cdn.reserve.it.kr/users/1/stores/2/thumbnails/' + storePublicId + '.cover-v2.jpg';
    render(<MemoryRouter initialEntries={['/my-reservations']}>
        <Routes>
            <Route path="/my-reservations" element={
                <Component reservation={{ ...reservation, storePublicId, storeMainImageUrl }} onOpenDetail={openDetail} />
            } />
            <Route path={'/store/' + storePublicId} element={<Link to="/my-reservations">예약으로 돌아가기</Link>} />
        </Routes>
    </MemoryRouter>);
    for (const target of ['가게명', '인증 표시']) {
        const store = await screen.findByRole('link', { name: '테스트 가게 가게 보기' });
        expect(screen.getByRole('button', { name: '테스트 가게 예약 상세 보기' })).not.toContainElement(store);
        expect(store).toHaveAttribute('href', '/store/' + storePublicId);
        await user.click(target === '가게명' ? within(store).getByText(reservation.storeName)
            : within(store).getByRole('img', { name: '인증 사업자가 운영하는 가게' }));
        await user.click(await screen.findByRole('link', { name: '예약으로 돌아가기' }));
        expect(openDetail).not.toHaveBeenCalled();
    }
    const photo = await screen.findByRole('button', { name: '테스트 가게 사진 크게 보기' });
    expect(screen.getByRole('button', { name: '테스트 가게 예약 상세 보기' })).not.toContainElement(photo);
    await user.click(photo);
    expect(await screen.findByLabelText('사진을 불러오는 중')).toBeInTheDocument();
    const original = document.querySelector('.reserve-photo-preview-image img');
    expect(original).toHaveAttribute('src', storeMainImageUrl);
    fireEvent.load(original);
    expect(screen.queryByLabelText('사진을 불러오는 중')).toBeNull();
    expect(photo).toBeInTheDocument();
    expect(openDetail).not.toHaveBeenCalled();
});
