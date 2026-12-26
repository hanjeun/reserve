import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import api from '../../api/axios';
import { fetchDashboardStats } from './dashboardStats';
import DashboardTab from './DashboardTab';
import StatisticsTab from '../business/StatisticsTab';
import WorkspacePanels from '../layout/WorkspacePanels';
import { chartPalette } from '../../styles/tokens';

vi.mock('../../api/axios', () => ({
    default: { get: vi.fn() },
}));

vi.mock('@tanstack/react-query', async importOriginal => ({
    ...await importOriginal(),
    useQuery: vi.fn(),
}));

vi.mock('../../hooks/useMyStores', () => ({
    default: () => ({ stores: [{ id: 7, name: '검사 가게' }], loading: false }),
}));

vi.mock('../../hooks/useQueryParamState', () => ({
    useQueryParamsState: defaults => [{ ...defaults, statisticsStore: '7' }, vi.fn()],
}));

vi.mock('recharts', async importOriginal => {
    const actual = await importOriginal();
    return {
        ...actual,
        Pie: props => createElement(actual.Pie, { ...props, isAnimationActive: false }),
    };
});

// jsdom의 실제 크기 측정만 대신하고 차트 렌더링과 탭 수명은 그대로 사용해요.
function observeCharts() {
    const targets = new Map();
    const Observer = globalThis.ResizeObserver;
    vi.stubGlobal('ResizeObserver', class extends Observer {
        constructor(notify) { super(notify); this.notify = notify; }
        observe(node) {
            super.observe(node);
            if (!node.classList.contains('reserve-chart-viewport')) return;
            this.viewport = node;
            targets.set(node, this.notify);
        }
        disconnect() {
            targets.delete(this.viewport);
            super.disconnect();
        }
    });
    const resize = (node, width, height) => {
        Object.defineProperties(node, {
            clientWidth: { configurable: true, value: width },
            clientHeight: { configurable: true, value: height },
        });
        act(() => targets.get(node)?.());
    };
    return { targets, resize };
}

describe('admin dashboard aggregation', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('keeps successful sources visible and reports the failed source', async () => {
        api.get
            .mockResolvedValueOnce({ page: { totalElements: 12 } })
            .mockRejectedValueOnce(new Error('reservation unavailable'))
            .mockResolvedValueOnce({ content: [{ entityType: 'STORE' }], page: { totalElements: 81 } })
            .mockResolvedValueOnce({ content: [], page: { totalElements: 230 } });

        const stats = await fetchDashboardStats();

        expect(stats.totalBiz).toBe(12);
        expect(stats.totalRes).toBe('-');
        expect(stats.trashCount).toBe(81);
        expect(stats.logCount).toBe(230);
        expect(stats.failedSources).toEqual(['예약 집계']);
        expect(stats.sources.reservations).toBe(false);
    });

    it('fails the query when every independent source fails', async () => {
        api.get.mockRejectedValue(new Error('offline'));

        await expect(fetchDashboardStats()).rejects.toThrow('Every dashboard source failed');
    });

    it('keeps both filtered status charts aligned with legend colors and no sector stroke', async () => {
        const { resize } = observeCharts();
        const statusCounts = { PENDING: 0, CONFIRMED: 3, UNCONFIRMED: 0, COMPLETED: 1 };
        api.get
            .mockResolvedValueOnce({ page: { totalElements: 1 } })
            .mockResolvedValueOnce({ total: 4, statusCounts })
            .mockResolvedValueOnce({ content: [], page: { totalElements: 0 } })
            .mockResolvedValueOnce({ content: [], page: { totalElements: 0 } });
        const dashboardStats = await fetchDashboardStats();
        const charts = [
            { Component: DashboardTab, title: '예약 상태 분포', data: dashboardStats },
            { Component: StatisticsTab, title: '상태별 분포', data: { statusBreakdown: statusCounts } },
        ];

        for (const { Component, title, data } of charts) {
            useQuery.mockReturnValue({ data, isLoading: false, isFetching: false, refetch: vi.fn() });
            const view = render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Component)));
            const chart = screen.getByRole('region', { name: title });
            resize(chart.querySelector('.reserve-chart-viewport'), 130, 130);
            const sectors = chart.querySelectorAll('.recharts-pie-sector path');
            expect(sectors).toHaveLength(2);
            expect(chart.querySelector('svg')).toHaveAttribute('width', '130');
            expect(chart.querySelector('svg')).toHaveAttribute('height', '130');

            ['예약 확정', '이용 완료'].forEach((label, index) => {
                expect(sectors[index]).toHaveAttribute('fill', chartPalette[index]);
                expect(sectors[index]).toHaveAttribute('stroke', 'none');
                const legend = within(chart.querySelector('[aria-hidden="true"]')).getByText(label);
                expect(legend.previousElementSibling).toHaveStyle({ background: chartPalette[index] });
                expect(legend.parentElement).toHaveTextContent(index === 0 ? '3건' : '1건');
            });
            view.unmount();
        }
    });

    it.each([
        {
            tab: 'dashboard', Component: DashboardTab, keepMounted: true, title: '예약 상태 분포', charts: 2, height: 240,
            data: {
                sources: { reservations: true, trash: true }, totalRes: 2, trashCount: 1,
                reservationPieData: [{ name: '예약 확정', value: 2 }], trashBarData: [{ name: '가게', count: 1 }],
            },
        },
        {
            tab: 'analytics', Component: StatisticsTab, keepMounted: false, title: '상태별 분포', charts: 3, height: 260,
            data: {
                statusBreakdown: { CONFIRMED: 2 }, reservationTrend: [{ date: '2026-01-01', value: 2 }],
                revenueTrend: [{ date: '2026-01-01', value: 1000 }],
            },
        },
    ])('$tab 차트는 크기를 확보한 뒤에만 표시하고 탭 복귀 후에 다시 측정해요', ({
        tab, Component, keepMounted, title, charts, height, data,
    }) => {
        const warn = vi.spyOn(console, 'warn');
        const { targets, resize } = observeCharts();
        const client = new QueryClient();
        const panel = activeKey => createElement(QueryClientProvider, { client }, createElement(WorkspacePanels, {
            activeKey, keepMounted, items: [
                { key: tab, label: tab, children: createElement(Component) },
                { key: 'other', label: '다른 작업', children: '다른 작업' },
            ],
        }));
        useQuery.mockReturnValue({ isLoading: true, isFetching: true, refetch: vi.fn() });
        const view = render(panel(tab));
        expect(targets.size).toBe(0);
        useQuery.mockReturnValue({ data, isLoading: false, isFetching: false, refetch: vi.fn() });
        view.rerender(panel(tab));
        expect(targets.size).toBe(charts);
        const pie = screen.getByRole('region', { name: title });
        const circle = pie.querySelector('.reserve-chart-viewport');
        const graph = [...targets.keys()].find(node => node !== circle);
        resize(circle, 0, 0);
        resize(graph, 350, 0);
        expect(view.container.querySelector('.recharts-surface')).toBeNull();
        resize(circle, 130, 130);
        for (const node of targets.keys()) {
            if (node === circle) continue;
            resize(node, 420, height);
            expect(node.querySelector('.recharts-surface')).toHaveAttribute('height', String(height));
            resize(node, 260, height);
            expect(node.querySelector('.recharts-surface')).toHaveAttribute('width', '260');
        }
        expect(view.container.querySelectorAll('.recharts-surface')).toHaveLength(charts);
        resize(graph, 0, height);
        expect(graph.querySelector('.recharts-surface')).toBeNull();
        resize(graph, 370, height);
        expect(graph.querySelector('.recharts-surface')).toHaveAttribute('width', '370');

        const table = within(pie).getByRole('button', { name: '데이터 표 보기' });
        fireEvent.click(table);
        expect(within(pie).getByRole('table')).toHaveTextContent('예약 확정');
        if (!keepMounted) expect(within(pie).getByRole('button', { name: '상태별 분포 CSV 다운로드' })).toBeEnabled();
        view.rerender(panel('other'));
        expect(targets.size).toBe(0);
        expect(view.container.querySelector('.recharts-surface')).toBeNull();
        resize(circle, 0, 0);
        view.rerender(panel(tab));
        expect(targets.size).toBe(charts);
        const restored = screen.getByRole('region', { name: title });
        expect(restored.querySelector('.recharts-surface')).toBeNull();
        resize(restored.querySelector('.reserve-chart-viewport'), 130, 130);
        expect(restored.querySelector('.recharts-surface')).toHaveAttribute('width', '130');
        if (keepMounted) {
            expect(restored).toBe(pie);
            expect(table).toHaveAttribute('aria-expanded', 'true');
        }
        view.unmount();
        expect(targets.size).toBe(0);
        expect(warn.mock.calls.flat().join(' ')).not.toMatch(/width\(.*height\(/i);
        client.clear();
    });
});
