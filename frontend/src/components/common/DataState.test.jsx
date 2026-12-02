import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DataState from './DataState';

describe('DataState', () => {
    it.each([
        [{ code: 'ERR_NETWORK' }, '서버에 연결할 수 없어요'],
        [{ response: { status: 403 } }, '조회 권한이 없어요'],
        [{ status: 429 }, '요청이 잠시 제한됐어요'],
        [{ status: 503 }, '서버에서 요청을 처리하지 못했어요'],
    ])('keeps a custom title and exposes the safe cause (%j)', (error, reason) => {
        render(<DataState state="error" title="게시물을 불러오지 못했어요." error={error} compact />);
        expect(screen.getByRole('alert')).toHaveTextContent('게시물을 불러오지 못했어요.');
        expect(screen.getByRole('alert')).toHaveTextContent(reason);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
    });

    it('preserves action guidance alongside the cause without reflecting unknown server text', () => {
        const view = render(<DataState state="error" title="설정을 불러오지 못했어요." error={{ status: 503 }} description="기존 설정은 유지돼요." />);
        expect(screen.getByRole('alert')).toHaveTextContent('서버에서 요청을 처리하지 못했어요.');
        expect(screen.getByRole('alert')).toHaveTextContent('기존 설정은 유지돼요.');
        view.rerender(<DataState state="error" title="설정을 불러오지 못했어요." error={{ message: 'private trace' }} />);
        expect(screen.getByRole('alert')).not.toHaveTextContent('private trace');
    });
    it('shows the empty store illustration with a fallback without inventing a retry action', () => {
        const { container } = render(<DataState state="empty" kind="store" title="등록된 가게가 없어요." />);

        expect(screen.getByText('등록된 가게가 없어요.')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        const picture = container.querySelector('img');
        expect(picture).toHaveAttribute('src', expect.stringContaining('empty-store-512.webp'));
        expect(picture).toHaveAttribute('alt', '');
        fireEvent.error(picture);
        expect(container.querySelector('.anticon-shop')).toBeTruthy();
    });

    it.each([false, true])('uses the server illustration and one retry for a connection failure (compact=%s)', compact => {
        const retry = vi.fn();
        const { container } = render(<DataState state="error" kind="reservation" subject="예약 목록"
            error={new Error('서버에 연결할 수 없어요.')} onRetry={retry} compact={compact} />);

        expect(screen.getByRole('alert')).toHaveTextContent('예약 목록을 불러오지 못했어요');
        const picture = container.querySelector('img');
        expect(picture).toHaveAttribute('src', expect.stringContaining('server-unavailable-512.webp'));
        expect(picture).toHaveAttribute('alt', '');
        expect(container.querySelector('.anticon-cloud-server')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(retry).toHaveBeenCalledOnce();
        fireEvent.error(picture);
        expect(container.querySelector('.reserve-state-illustration__fallback')).toHaveAttribute('data-embedded', 'server-unavailable');
    });

    it('shows restricted access for a permission failure without exposing a server message', () => {
        const { container } = render(<DataState state="error" requestType="detail" subject="가게 정보"
            error={{ status: 403, message: 'private permission trace' }} onRetry={vi.fn()} />);

        expect(screen.getByRole('alert')).toHaveTextContent('권한');
        expect(screen.queryByText('private permission trace')).not.toBeInTheDocument();
        expect(container.querySelector('img')).toHaveAttribute('src', expect.stringContaining('access-restricted-512.webp'));
        expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument();
    });

    it.each([404, 410])('offers navigation instead of retry for detail status %s', (status) => {
        const goToList = vi.fn();
        const { container } = render(<DataState state="error" requestType="detail" kind="store" subject="가게 정보"
            error={{ response: { status }, message: 'private missing trace' }} onRetry={vi.fn()}
            missingAction={<button onClick={goToList}>가게 목록으로</button>} />);

        expect(screen.getByRole('alert')).toHaveTextContent(status === 404 ? '찾을 수 없어요' : '더 이상 볼 수 없어요');
        expect(screen.getByRole('alert')).not.toHaveTextContent('목록이 비어 있는');
        expect(screen.queryByRole('button', { name: '다시 불러오기' })).not.toBeInTheDocument();
        expect(container.querySelector('img')).toHaveAttribute('src', expect.stringContaining('not-found-512.webp'));
        fireEvent.click(screen.getByRole('button', { name: '가게 목록으로' }));
        expect(goToList).toHaveBeenCalledOnce();
    });

    it('keeps the refresh arrow and rotates it while a retry request is in flight', () => {
        const { container } = render(<DataState state="error" subject="가게 목록"
            error={new Error('서버에 연결할 수 없어요.')} onRetry={vi.fn()} retrying />);

        expect(container.querySelector('.anticon-sync.anticon-spin')).toBeTruthy();
        expect(container.querySelector('.reserve-btn__center-spinner .reserve-arc-spinner')).toBeNull();
    });

    it('follows a returned request even when the caller has no separate retrying flag', async () => {
        let resolve;
        const retry = vi.fn(() => new Promise(done => { resolve = done; }));
        const { container } = render(<DataState state="error" title="가게 소식 상태를 불러오지 못했어요." onRetry={retry} />);
        const button = screen.getByRole('button', { name: '다시 불러오기' });
        fireEvent.click(button);
        expect(button).toHaveClass('reserve-retry-button');
        expect(button).toHaveAttribute('aria-busy', 'true');
        expect(container.querySelector('.anticon-sync.anticon-spin')).toBeTruthy();
        await act(async () => resolve());
        expect(button).toBeEnabled();
        expect(retry).toHaveBeenCalledOnce();
    });
});
