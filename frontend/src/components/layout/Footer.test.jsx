import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AppFooter from './Footer';
import { PublicGuideFooter } from './FooterContent';
import { watchCopyrightYear } from '../../utils/copyrightYear';

vi.mock('../common/InquiryModal', () => ({ default: ({ open, onClose }) => open
    ? <div role="dialog" aria-label="문의하기"><button onClick={onClose}>닫기</button></div> : null }));

const LocationProbe = () => {
    const { pathname } = useLocation();
    return <output aria-label="현재 경로">{pathname}</output>;
};

describe('AppFooter', () => {
    it('shows only the current Seoul year across midnight and a suspended page restore', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-31T14:59:59.999Z'));
        const view = render(<MemoryRouter><AppFooter /></MemoryRouter>);
        try {
            const footer = screen.getByRole('contentinfo');
            expect(footer).toHaveTextContent('© 2026 RESERVE · 본 서비스는 포트폴리오 목적으로 제작됐어요.');
            act(() => { vi.advanceTimersByTime(1); });
            expect(footer).toHaveTextContent('© 2027 RESERVE');
            vi.setSystemTime(new Date('2027-12-31T15:00:00Z'));
            act(() => { window.dispatchEvent(new Event('pageshow')); });
            expect(footer).toHaveTextContent('© 2028 RESERVE');
        } finally {
            view.unmount();
            vi.useRealTimers();
        }
    });

    it('refreshes the year in prerendered HTML on first display and when the tab becomes visible', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-31T14:00:00Z'));
        const html = new DOMParser().parseFromString(renderToStaticMarkup(<PublicGuideFooter />), 'text/html');
        const label = html.querySelector('[data-copyright-year]');
        expect(label.textContent).toBe('2026');
        vi.setSystemTime(new Date('2026-12-31T15:00:00Z'));
        const stop = watchCopyrightYear(year => { label.textContent = year; });
        try {
            expect(label.textContent).toBe('2027');
            vi.setSystemTime(new Date('2028-02-01T00:00:00Z'));
            document.dispatchEvent(new Event('visibilitychange'));
            expect(label.textContent).toBe('2028');
        } finally {
            stop();
            const activeTimers = vi.getTimerCount();
            vi.useRealTimers();
            expect(activeTimers).toBe(0);
        }
    });

    it('opens and closes the inquiry modal without navigating away', async () => {
        const user = userEvent.setup();
        render(<MemoryRouter initialEntries={['/']}><AppFooter /><LocationProbe /></MemoryRouter>);
        await user.click(screen.getByRole('button', { name: '문의하기' }));
        expect(await screen.findByRole('dialog', { name: '문의하기' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '닫기' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('status', { name: '현재 경로' })).toHaveTextContent('/');
    });

    it('keeps the content-source notice alongside the other legal links', async () => {
        const user = userEvent.setup();
        render(<MemoryRouter initialEntries={['/']}><AppFooter /><LocationProbe /></MemoryRouter>);

        await user.click(screen.getByRole('button', { name: '콘텐츠 출처·권리' }));

        expect(screen.getByRole('status', { name: '현재 경로' })).toHaveTextContent('/content-sources');
    });

    it.each([
        ['사용자 이용안내', '/guide/user'],
        ['사업자 이용안내', '/guide/business'],
        ['공통 이용안내', '/guide/common'],
    ])('links %s from the guide column', async (name, destination) => {
        const user = userEvent.setup();
        render(<MemoryRouter initialEntries={['/']}><AppFooter /><LocationProbe /></MemoryRouter>);

        expect(screen.getByText('이용안내')).toBeInTheDocument();
        expect(screen.queryByText('서비스', { exact: true })).toBeNull();
        await user.click(screen.getByRole('button', { name }));

        expect(screen.getByRole('status', { name: '현재 경로' })).toHaveTextContent(destination);
    });
});
