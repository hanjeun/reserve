import { useLayoutEffect, useState } from 'react';
import PropTypes from 'prop-types';
import AssistantWatchResult from '../src/components/chat/AssistantWatchResult';
import AssistantWatchStop from '../src/components/chat/AssistantWatchStop';
import SegmentedControl from '../src/components/common/SegmentedControl';

const sample = {
    id: 'ea42f6f9-6a3c-4f39-8254-8b34f2601610', name: '예시 가게', date: '2030-04-23',
    from: '19:00', until: '20:00', guests: 2, expiresAt: Date.parse('2030-04-23T10:10:00Z'),
};
const options = [7, 30, 90].map(days => ({ value: days + 'd', label: days + '일' }));

function PeriodChoice() {
    const [range, setRange] = useState('30d');
    return <SegmentedControl aria-label="통계 기간" value={range} onChange={setRange} options={options} />;
}

export function WatchExample({ theme = 'light', surface = 'standard', state = 'WAITING', selector = false }) {
    const [stopping, setStopping] = useState(false);
    useLayoutEffect(() => {
        const root = document.documentElement;
        const previous = [root.getAttribute('data-theme'), root.getAttribute('data-surface')];
        root.dataset.theme = theme;
        root.dataset.surface = surface;
        return () => ['data-theme', 'data-surface'].forEach((name, index) => {
            if (previous[index] == null) root.removeAttribute(name);
            else root.setAttribute(name, previous[index]);
        });
    }, [theme, surface]);
    const time = ['PENDING', 'CONFIRMED', 'SUBMITTING'].includes(state) ? '19:30' : undefined;
    return <div lang="ko" style={{ width: 'min(360px, 90vw)', padding: 16, boxSizing: 'border-box',
        background: 'var(--c-bg-default)', color: 'var(--c-text-primary)' }}>
        {selector ? <PeriodChoice /> : <section className="reserve-messenger-ai-booking" aria-label="자동 예약">
            <AssistantWatchResult view={{ ...sample, state, time }} stopping={state === 'WAITING' && stopping} />
            {state === 'WAITING' && <AssistantWatchStop disabled={stopping} onStop={() => setStopping(true)} />}
        </section>}
    </div>;
}
WatchExample.propTypes = { theme: PropTypes.string, surface: PropTypes.string, state: PropTypes.string, selector: PropTypes.bool };
