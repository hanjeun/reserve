import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import RouteLoadingSkeleton, { RouteSkeletonPreview } from './RouteLoadingSkeleton';
import { usePageSkeletonModule } from './routeSkeletonLoader';
import { createLoadingPresentation, LoadingPresentationContext, useMarkSkeletonShown } from './loadingPresentation';

vi.mock('./routeSkeletonLoader', () => ({ usePageSkeletonModule: vi.fn() }));

function ArrivedSkeleton() {
    useMarkSkeletonShown();
    return <div className="arrived-skeleton">검색 골격</div>;
}

describe('pending route skeleton presentation', () => {
    it('keeps the original public article when the boot shell hands off to suspense, only for its own document', () => {
        const container = document.createElement('div');
        container.id = 'root';
        container.innerHTML = '<main data-prerendered-guide="/guide/user"><div>공개 본문</div></main>';
        const article = container.querySelector('main > div');
        document.body.append(container);
        const fallback = (key, path, documentEntry) => <MemoryRouter key={key} initialEntries={[path]}>
            <LoadingPresentationContext.Provider value={createLoadingPresentation(key, { documentEntry })}>
                <RouteLoadingSkeleton />
            </LoadingPresentationContext.Provider>
        </MemoryRouter>;
        const view = render(fallback('boot', '/guide/user', true), { container });
        expect(screen.getByText('공개 본문')).toBe(article);
        view.rerender(fallback('lazy', '/guide/user/', true));
        expect(screen.getByText('공개 본문')).toBe(article);
        expect(usePageSkeletonModule).not.toHaveBeenCalled();
        view.rerender(fallback('other', '/guide/business', true));
        expect(screen.queryByText('공개 본문')).toBeNull();
        expect(usePageSkeletonModule).toHaveBeenCalledWith('guide');
    });

    it.each(['mailbox', 'inquiries'])('관리자 %s 골격 코드가 도착하기 전에도 목록을 표시해요', tab => {
        vi.mocked(usePageSkeletonModule).mockReturnValue(null);
        const { container } = render(<RouteSkeletonPreview pathname="/admin" search={`?tab=${tab}`} />);
        expect(container.querySelector('.reserve-workspace-heading')).toHaveTextContent(tab === 'mailbox' ? '메일함' : '문의 관리');
        expect(container.querySelector('.reserve-mail-list-panel .reserve-mail-row-skeleton')).toBeInTheDocument();
        expect(container.querySelector('.reserve-mail-detail-panel .reserve-skeleton-block')).toBeInTheDocument();
        expect(container.querySelector('button, input, a')).toBeNull();
    });

    it('keeps the route busy without showing or recording a mismatched generic skeleton', () => {
        vi.mocked(usePageSkeletonModule).mockReturnValue(null);
        const presentation = createLoadingPresentation('cold-navigation');
        const content = (
            <LoadingPresentationContext.Provider value={presentation}>
                <RouteSkeletonPreview pathname="/search" />
            </LoadingPresentationContext.Provider>
        );
        const { container, rerender } = render(content);
        const status = screen.getByRole('status', { name: '화면을 불러오는 중' });
        expect(status).toHaveAttribute('aria-busy', 'true');
        expect(status.tagName).toBe('OUTPUT');
        const visual = status.parentElement.querySelector('[inert]');
        expect(visual).toHaveAttribute('inert');
        expect(visual).toHaveAttribute('aria-hidden', 'true');
        expect(status).not.toContainElement(visual);
        expect(visual.firstElementChild).toHaveStyle({ minHeight: 'calc(100svh - 64px)' });
        expect(visual.querySelector('.reserve-skeleton-block')).toBeNull();
        expect(presentation.getSnapshot()).toBe(false);

        vi.mocked(usePageSkeletonModule).mockReturnValue({ default: ArrivedSkeleton });
        rerender(
            <LoadingPresentationContext.Provider value={presentation}>
                <RouteSkeletonPreview pathname="/search" />
            </LoadingPresentationContext.Provider>,
        );
        expect(container.querySelector('.arrived-skeleton')).toHaveTextContent('검색 골격');
        expect(presentation.getSnapshot()).toBe(true);
        expect(status.parentElement).toHaveClass('reserve-route-skeleton--search');
    });
});
