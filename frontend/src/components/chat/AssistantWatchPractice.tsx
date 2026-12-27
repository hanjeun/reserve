import { Activity, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { useForm } from '@tanstack/react-form';
import AssistantVirtualRows from './AssistantVirtualRows';
import { validWatchWindow, type WatchWindow } from '../../utils/assistantWatchContract';
import Button from '../common/Button';
import { FormField } from '../common/FormModal';
import FormInput from '../common/FormInput';
import SegmentedControl from '../common/SegmentedControl';

type Mode = 'virtual' | 'all';
type Tab = 'form' | 'results';
type Draft = Record<'from' | 'until' | 'guests' | 'deposit', string>;
type Props = { list?: Mode; start?: Tab };
const initial: WatchWindow = { date: '2030-08-16', from: '18:00', until: '20:00', guests: 2 };
const count = 500;
const minute = /^([01]\d|2[0-3]):[0-5]\d$/;
const labels = { from: '시작 시각', until: '종료 시각', guests: '인원(명)', deposit: '모의 예약금(원)' };
const modes = [{ value: 'virtual', label: '가상 목록' }, { value: 'all', label: '전체 목록' }] as const;
const tabs = [{ value: 'form', label: '예약 조건' }, { value: 'results', label: '검색 결과' }] as const;
const button = { size: 'sm', onUnavailable: undefined, icon: null, loadingIcon: null, style: {}, className: '' };

function validate({ value }: { value: Draft }) {
    const fields: Partial<Record<keyof Draft, string>> = {};
    if (!minute.test(value.from)) fields.from = '18:00처럼 입력해 주세요.';
    if (!minute.test(value.until)) fields.until = '20:00처럼 입력해 주세요.';
    else if (!fields.from && value.from >= value.until) fields.until = '시작보다 늦은 시각을 입력해 주세요.';
    if (!/^([1-9]|1\d|20)$/.test(value.guests)) fields.guests = '1명부터 20명까지 입력해 주세요.';
    if (value.deposit !== '0') fields.deposit = '예약금이 0원일 때만 가능해요.';
    return Object.keys(fields).length ? { fields } : undefined;
}

function Criteria({ apply, remember }: { apply: (value: WatchWindow) => void; remember: (input: HTMLInputElement) => void }) {
    const formNode = useRef<HTMLFormElement>(null);
    const form = useForm({
        defaultValues: { from: initial.from, until: initial.until, guests: String(initial.guests), deposit: '0' },
        validators: { onSubmit: validate },
        onSubmitInvalid: ({ value }) => {
            const first = Object.keys(validate({ value })?.fields ?? {})[0];
            const input = formNode.current?.elements.namedItem(first);
            if (input instanceof HTMLInputElement) input.focus();
        },
        onSubmit: ({ value }) => {
            const window = { date: initial.date, from: value.from, until: value.until, guests: Number(value.guests) };
            if (value.deposit === '0' && validWatchWindow(window)) apply(window);
        },
    });
    return <form ref={formNode} className="reserve-messenger-ai-booking" aria-label="모의 예약 조건" noValidate
        onFocusCapture={event => { if (event.target instanceof HTMLInputElement) remember(event.target); }}
        onSubmit={event => { event.preventDefault(); void form.handleSubmit(); }}>
        <p>{initial.date} · 한국 시간 · 종료 시각은 제외해요.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            {(['from', 'until', 'guests', 'deposit'] as const).map(name => <form.Field key={name} name={name}>
                {field => <FormField label={labels[name]} error={field.state.meta.errors[0]}>
                    <FormInput id={undefined} name={name} prefix={null} suffix={null} style={{ width: '100%' }}
                        placeholder={form.options.defaultValues?.[name]} maxLength={8} autoComplete="off"
                        inputMode={name === 'guests' || name === 'deposit' ? 'numeric' : 'text'}
                        value={field.state.value} onBlur={field.handleBlur}
                        onChange={(event: ChangeEvent<HTMLInputElement>) => field.handleChange(event.target.value)} />
                </FormField>}
            </form.Field>)}
        </div>
        <Button {...button} htmlType="submit" onClick={undefined}>모의 결과 보기</Button>
    </form>;
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const twoDigits = (n: number) => String(n).padStart(2, '0');
type Rows = { criteria: WatchWindow; tick: number };

function Slot({ index, criteria, tick }: Rows & { index: number }) {
    const start = minutes(criteria.from);
    const at = start + Math.floor(index * (minutes(criteria.until) - start) / count);
    const available = criteria.guests + (index + tick) % (21 - criteria.guests);
    return <>
        <strong>모의 공간 {index + 1}</strong>
        <span>{twoDigits(Math.floor(at / 60))}:{twoDigits(at % 60)} · 남은 자리 {available}명 · 예약금 0원</span>
    </>;
}

function Results({ source, viewport, list, onUpdate, back, ...rows }: Rows & {
    source: EventTarget; viewport: RefObject<HTMLDivElement | null>; list: Mode;
    onUpdate: (mode: Mode) => void; back: () => void;
}) {
    const [mode, setMode] = useState(list);
    // 숨겨진 결과는 구독을 해제하고 표시 방식을 바꿀 때는 같은 구독에서 최신 선택을 읽어요.
    const deliver = useEffectEvent(() => onUpdate(mode));
    useEffect(() => {
        const receive = () => deliver();
        source.addEventListener('vacancies', receive);
        return () => source.removeEventListener('vacancies', receive);
    }, [source]);
    const { from, until, guests } = rows.criteria;
    return <div className="reserve-messenger-ai-booking">
        <p>{from} 이상 {until} 미만 · {guests}명 · 모의 결과 {count}건</p>
        <SegmentedControl id={undefined} aria-labelledby={undefined} aria-label="목록 표시" options={modes} value={mode}
            onChange={(next: Mode) => setMode(next)} />
        <div ref={viewport} role="region" aria-label={'모의 예약 결과 ' + count + '건'} tabIndex={0}
            className="reserve-messenger-ai-result" style={{ height: 260, overflow: 'auto' }}>
            {mode === 'virtual' ? <AssistantVirtualRows viewport={viewport} count={count} row={index => <Slot {...rows} index={index} />} />
                : <ul className="reserve-messenger-ai-reservations">
                    {Array.from({ length: count }, (_, index) => <li key={index}><Slot {...rows} index={index} /></li>)}
                </ul>}
        </div>
        <Button {...button} variant="ghost-sm" onClick={back}>조건으로 돌아가기</Button>
    </div>;
}

function Session({ list = 'virtual', start = 'form' }: Props) {
    const [tab, setTab] = useState(start);
    const [criteria, setCriteria] = useState(initial);
    const [source] = useState(() => new EventTarget());
    const [updates, setUpdates] = useState({ tick: 0, mode: list });
    const viewport = useRef<HTMLDivElement>(null);
    const lastInput = useRef<HTMLInputElement>(null);
    const focus = useRef<Tab | null>(null);
    useLayoutEffect(() => {
        if (focus.current === 'results') viewport.current?.focus({ preventScroll: true });
        if (focus.current === 'form') lastInput.current?.focus({ preventScroll: true });
        focus.current = null;
    }, [tab]);
    const apply = (value: WatchWindow) => {
        setCriteria(value);
        focus.current = 'results';
        setTab('results');
    };
    return <>
        <SegmentedControl id={undefined} aria-labelledby={undefined} aria-label="예약 화면" options={tabs}
            value={tab} onChange={(next: Tab) => setTab(next)} />
        <Activity mode={tab === 'form' ? 'visible' : 'hidden'}>
            <Criteria apply={apply} remember={input => { lastInput.current = input; }} />
        </Activity>
        <Activity mode={tab === 'results' ? 'visible' : 'hidden'}>
            <Results source={source} viewport={viewport} criteria={criteria} tick={updates.tick} list={list}
                onUpdate={mode => setUpdates(previous => ({ mode, tick: previous.tick + 1 }))}
                back={() => { focus.current = 'form'; setTab('form'); }} />
        </Activity>
        <div className="reserve-messenger-ai-preference-actions">
            <Button {...button} variant="outline" onClick={() => source.dispatchEvent(new Event('vacancies'))}>빈자리 변동 보내기</Button>
            <span role="status">{updates.mode === 'virtual' ? '가상' : '전체'} 목록 갱신 {updates.tick}회</span>
        </div>
        <p>검색 결과를 볼 때만 빈자리 변동을 반영해요.</p>
    </>;
}

export default function AssistantWatchPractice(props: Props) {
    const [member, setMember] = useState<'A' | 'B'>('A');
    return <section aria-label="자동 예약 실습" className="reserve-messenger-ai-booking" style={{ width: 'min(392px, 88vw)' }}>
        <div className="reserve-messenger-ai-preference-actions">
            <strong>연습 계정 {member}</strong>
            <Button {...button} variant="ghost-sm" onClick={() => setMember(member === 'A' ? 'B' : 'A')}>계정 전환</Button>
        </div>
        <p>가상 데이터로 연습해요. 실제 예약이나 결제는 발생하지 않아요.</p>
        <Session key={member} {...props} />
    </section>;
}
