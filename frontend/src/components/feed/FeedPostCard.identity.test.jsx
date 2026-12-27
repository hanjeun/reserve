import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import FeedPostCard from './FeedPostCard';

it('가게 링크에서 이름과 인증 배지를 묶고 웨이팅, 문의와 구분해요', () => {
    const store = { id: 7, publicId: '00000000-0000-4000-8000-000000000007', name: '테스트 인증 가게',
        waitingEnabled: true, verifiedBusiness: true };
    render(<MemoryRouter><FeedPostCard post={{ id: 1, state: 'DRAFT', store, author: { nickname: '테스트 회원' } }} /></MemoryRouter>);

    const link = screen.getByRole('link', { name: /^테스트 인증 가게/ });
    const badge = within(link).getByRole('img', { name: '인증 사업자가 운영하는 가게' });
    const name = within(link).getByText(store.name);
    expect(badge.parentElement).toHaveClass('reserve-identity-name');
    expect(name.nextElementSibling).toBe(badge);
    expect(link.firstElementChild).toHaveClass('reserve-interface-icon');
    expect(screen.getByRole('link', { name: '웨이팅' })).not.toContainElement(badge);
    expect(screen.getByRole('link', { name: '문의' })).not.toContainElement(badge);
});
