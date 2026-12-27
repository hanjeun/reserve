import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.mock('../../store/useAuthStore', () => {
    const state = { user: { id: 7, role: 'USER' }, isLoggedIn: true };
    return { default: Object.assign(selector => selector ? selector(state) : state, {
        getState: () => state, subscribe: () => () => {},
    }) };
});
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => ({}) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({}) }));

let HeaderAccountMenu;

beforeAll(async () => {
    // AntD가 모듈을 읽을 때 애니메이션 지원 여부를 결정해요.
    vi.stubGlobal('AnimationEvent', Event);
    vi.stubGlobal('TransitionEvent', Event);
    HeaderAccountMenu = (await import('./HeaderAccountMenu')).default;
});

afterAll(() => {
    delete document.documentElement.dataset.modalMotion;
    vi.unstubAllGlobals();
});

it('내 계정 메뉴가 실제 AntD 팝업의 첫 진입·퇴장·재진입에 같은 모달 모션을 연결해요', async () => {
    document.documentElement.dataset.modalMotion = 'scale';
    render(<MemoryRouter><header className="reserve-header"><HeaderAccountMenu /></header></MemoryRouter>);
    const open = screen.getByRole('button', { name: '내 계정 메뉴 열기' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    const motion = async phase => {
        const popup = await waitFor(() => {
            const node = document.querySelector('.reserve-header .reserve-header-account-popup');
            expect(node).toHaveClass('reserve-modal-fade-' + phase + '-active');
            return node;
        });
        fireEvent.animationEnd(popup);
    };
    fireEvent.click(open);
    await motion('appear');
    expect(open).toHaveAttribute('aria-expanded', 'true');
    const reservations = screen.getByRole('menuitem', { name: '내 예약 확인' });
    expect(reservations.querySelector('.anticon-calendar svg')).toBeVisible();
    expect(screen.getByRole('menuitem', { name: '임시보관함' })).toBeVisible();
    fireEvent.click(open);
    await motion('leave');
    expect(open).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(open);
    await motion('enter');
    expect(open).toHaveAttribute('aria-expanded', 'true');
});
