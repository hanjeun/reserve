import { watchClock, type WatchView } from '../../utils/assistantWatchContract';
import { watchLabels } from './assistantWatchMachine';

export default function AssistantWatchResult({ view, stopping }: { view: WatchView; stopping: boolean }) {
    'use memo';
    const { name, date, from, until, guests, time, state, expiresAt } = view;
    const period = time || (from + ' 이상 ' + until + ' 미만');
    const progress = stopping ? '자동 신청 중지 여부를 확인하고 있어요.'
        : watchLabels[state] + (state === 'WAITING' ? ' ' + watchClock(expiresAt) + '까지 확인해요.' : '');
    return <>
        <strong>{name} · 자동 예약</strong>
        <p>{date} · {period} · {guests}명 · 예약금 0원</p>
        <p role="status">{progress}</p>
    </>;
}
