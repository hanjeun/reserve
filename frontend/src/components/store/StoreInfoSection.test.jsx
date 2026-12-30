import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import postcss from 'postcss';
import surfaceCss from '../../styles/global/feature-surfaces.css?raw';
import StoreInfoSection from './StoreInfoSection';

const paid = { noShowDeposit: 3000, allowLatePayment: false, paymentTimeoutMinutes: 60, fullRefundDays: 3, partialRefundDays: 1, partialRefundRate: 50 };

it('가게 상세 주소는 정보 값의 색을 따르고 마우스를 올린 동안만 연해져요', () => {
    render(<div className="reserve-store-detail"><StoreInfoSection store={{ address: '합성 주소' }} /></div>);
    const link = screen.getByRole('link');
    const rules = [];
    postcss.parse(surfaceCss).walkDecls('color', decl => {
        if (decl.parent.selector?.includes('.reserve-store-info-link')) rules.push(decl);
    });
    const [normal, hover] = rules;
    expect(link.matches(normal.parent.selector)).toBe(true);
    expect(normal.value).toBe('inherit');
    expect(hover.parent.parent.params).toContain('(hover: hover)');
    expect(hover.parent.selector).toContain(':hover:not(:focus-visible)');
    expect(hover.value).toContain('var(--c-text-tertiary');
});

it('shows the full address but searches Kakao with the same base address as the map', () => {
    const store = { address: '합성로 3', addressDetail: '예시관 가상층', latitude: 1, longitude: 2 };
    const { rerender } = render(<StoreInfoSection store={store} />);
    const url = 'https://map.kakao.com/link/search/' + encodeURIComponent(store.address);
    expect(screen.getByRole('link', { name: '합성로 3 예시관 가상층' })).toHaveAttribute('href', url);
    rerender(<StoreInfoSection store={{ ...store, addressDetail: '합성관' }} />);
    expect(screen.getByRole('link', { name: '합성로 3 합성관' })).toHaveAttribute('href', url);
});

it('shows the actual expiry policy for immediate paid reservations', () => {
    render(<StoreInfoSection store={paid} />);
    expect(screen.getByText('3,000원 (신청할 때 결제)')).toBeInTheDocument();
    expect(screen.getByText('결제 마감')).toBeInTheDocument();
    expect(screen.getByText('예약 신청 후 1시간 이내 미결제 대기 예약 자동 취소')).toBeInTheDocument();
});

it('does not promise unpaid expiry when the paid store allows late payment', () => {
    render(<StoreInfoSection store={{ ...paid, allowLatePayment: true }} />);
    expect(screen.getByText('3,000원 (예약 후 결제 가능)')).toBeInTheDocument();
    expect(screen.getByText('나중 결제 허용 · 미결제 자동 취소 없음')).toBeInTheDocument();
    expect(screen.queryByText(/1시간 이내/)).not.toBeInTheDocument();
});

it('preserves an unlimited timeout and uses 30 minutes only for an absent timeout', () => {
    const { rerender } = render(<StoreInfoSection store={{ ...paid, paymentTimeoutMinutes: 0 }} />);
    expect(screen.getByText('결제 시간 제한 없음 · 미결제 자동 취소 없음')).toBeInTheDocument();
    expect(screen.queryByText('예약 신청 후 30분 이내 미결제 대기 예약 자동 취소')).not.toBeInTheDocument();
    rerender(<StoreInfoSection store={{ ...paid, paymentTimeoutMinutes: null }} />);
    expect(screen.getByText('예약 신청 후 30분 이내 미결제 대기 예약 자동 취소')).toBeInTheDocument();
});

it('does not expose stale payment and refund options on a free or waiting-only store', () => {
    const { rerender } = render(<StoreInfoSection store={{ ...paid, noShowDeposit: 0, allowLatePayment: true }} />);
    for (const label of ['노쇼 예약금', '결제 마감', '환불 정책']) expect(screen.queryByText(label)).not.toBeInTheDocument();
    rerender(<StoreInfoSection store={{ ...paid, reservationEnabled: false, openTime: '09:00', closeTime: '18:00', breakStartTime: '12:00', breakEndTime: '13:00' }} />);
    expect(screen.getByText('09:00 ~ 18:00')).toBeInTheDocument();
    expect(screen.queryByText(/브레이크/)).not.toBeInTheDocument();
    expect(screen.queryByText('노쇼 예약금')).not.toBeInTheDocument();
});

it('does not promise an inactive partial-refund interval or a refund when full refunds are disabled', () => {
    const { rerender } = render(<StoreInfoSection store={{ ...paid, fullRefundDays: 1, partialRefundDays: 1 }} />);
    expect(screen.queryByText(/50% 환불/)).not.toBeInTheDocument();
    rerender(<StoreInfoSection store={{ ...paid, fullRefundDays: 0 }} />);
    expect(screen.queryByText('환불 정책')).not.toBeInTheDocument();
});
