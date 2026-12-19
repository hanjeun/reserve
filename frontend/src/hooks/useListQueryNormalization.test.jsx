import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import useListQueryNormalization, { useListSearchParams } from './useListQueryNormalization';

function Probe() {
    const [params, setParams] = useListSearchParams();
    useListQueryNormalization(params);
    const location = useLocation();
    const navigate = useNavigate();
    return <>
        <output data-testid="url">{location.pathname}{location.search}{location.hash}</output>
        <output data-testid="state">{JSON.stringify(location.state)}</output>
        <button onClick={() => setParams(current => { current.set('keyword', 'tea'); current.set('page', '1'); return current; })}>검색</button>
        <button onClick={() => navigate(-1)}>뒤로</button>
    </>;
}

describe('public list query normalization', () => {
    it('preserves a shared hash and route state, without stacking identical filter entries', async () => {
        const user = userEvent.setup();
        render(<MemoryRouter initialEntries={[{
            pathname: '/waiting', search: '?page=2&status=OPEN&region=all&utm_source=guide', hash: '#stores', state: { from: 'guide' },
        }]}><Probe /></MemoryRouter>);
        const search = screen.getByRole('button', { name: '검색' });
        await user.click(search);
        await user.click(search);
        expect(screen.getByTestId('url').textContent).toBe(
            '/waiting?view=cards&keyword=tea&region=all&status=OPEN&sort=recommended&page=1&utm_source=guide#stores');
        expect(screen.getByTestId('state').textContent).toBe('{"from":"guide"}');
        await user.click(screen.getByRole('button', { name: '뒤로' }));
        expect(screen.getByTestId('url').textContent).toBe(
            '/waiting?view=cards&region=all&status=OPEN&sort=recommended&page=2&utm_source=guide#stores');
    });

    it('keeps default selections while removing unsupported options without adding history', async () => {
        const user = userEvent.setup();
        render(<MemoryRouter initialEntries={['/guide/user', {
            pathname: '/feed', search: '?view=all&page=1&utm_source=guide&unknown=yes', hash: '#latest', state: { origin: 'guide' },
        }]} initialIndex={1}><Probe /></MemoryRouter>);
        await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/feed?view=all&region=all&page=1&utm_source=guide#latest'));
        expect(screen.getByTestId('state')).toHaveTextContent('{"origin":"guide"}');
        await user.click(screen.getByRole('button', { name: '뒤로' }));
        expect(screen.getByTestId('url')).toHaveTextContent(/^\/guide\/user$/);
    });

    it.each(['/feed?view=drafts&page=2', '/benefits?newsType=BENEFIT&period=all&page=2'])('keeps meaningful state in %s', url => {
        render(<MemoryRouter initialEntries={[url]}><Probe /></MemoryRouter>);
        expect(screen.getByTestId('url')).toHaveTextContent(url);
    });
});
