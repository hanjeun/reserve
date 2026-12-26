import { useLayoutEffect, useRef, type ChangeEvent } from 'react';
import { useForm } from '@tanstack/react-form';
import { validWatchWindow, watchDeadline, type WatchTask, type WatchWindow } from '../../utils/assistantWatchContract';
import Button from '../common/Button';
import { FormField } from '../common/FormModal';
import FormInput from '../common/FormInput';

type Draft = Record<'from' | 'until' | 'guests', string>;
type Props = { task: WatchTask; criteria: WatchWindow; review: (criteria: WatchWindow) => void };
const labels = { from: '시작 시각', until: '종료 시각', guests: '인원(명)' };
const minute = /^([01]\d|2[0-3]):[0-5]\d$/;
const button = { size: 'sm', onUnavailable: undefined, icon: null, loadingIcon: null, style: {}, className: '' };

const draft = ({ from, until, guests }: WatchWindow): Draft => ({ from, until, guests: String(guests) });
const selection = (date: string, input: Draft): WatchWindow => ({ ...input, date, guests: Number(input.guests) });

function validation(task: WatchTask, value: Draft) {
    const fields: Partial<Record<keyof Draft, string>> = {};
    if (!minute.test(value.from)) fields.from = '18:00처럼 입력해 주세요.';
    if (!minute.test(value.until)) fields.until = '20:00처럼 입력해 주세요.';
    else if (!fields.from && value.from >= value.until) fields.until = '시작보다 늦은 시각을 입력해 주세요.';
    else if (watchDeadline(task, selection(task.watch.date, value)) <= Date.now()) fields.until = '확인 시간이 지났어요.';
    if (!/^([1-9]|1\d|20)$/.test(value.guests)) fields.guests = '1명부터 20명까지 입력해 주세요.';
    return Object.keys(fields).length ? { fields } : undefined;
}

export default function AssistantWatchEditor({ task, criteria, review }: Props) {
    const node = useRef<HTMLFormElement>(null);
    const focus = (field: string) => {
        const input = node.current?.elements.namedItem(field);
        if (input instanceof HTMLInputElement) input.focus();
    };
    useLayoutEffect(() => { focus('from'); }, []);
    const form = useForm({
        defaultValues: draft(criteria),
        validators: { onSubmit: ({ value }) => validation(task, value) },
        onSubmitInvalid: ({ value }) => focus(Object.keys(validation(task, value)?.fields ?? {})[0] ?? 'from'),
        onSubmit: ({ value }) => {
            const next = selection(task.watch.date, value);
            if (validWatchWindow(next)) review(next);
        },
    });
    return <form ref={node} className="reserve-messenger-ai-booking" aria-label="자동 신청 조건 수정" noValidate
        onSubmit={event => { event.preventDefault(); event.stopPropagation(); void form.handleSubmit(); }}>
        <p>{task.watch.date} · 한국 시간 · 종료 시각은 제외해요.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            {(['from', 'until', 'guests'] as const).map(name => <form.Field key={name} name={name}>
                {field => <FormField label={labels[name]} error={field.state.meta.errors[0]}>
                    <FormInput id={undefined} name={name} prefix={null} suffix={null} style={{ width: '100%' }}
                        placeholder={name === 'guests' ? '2' : '19:00'} maxLength={name === 'guests' ? 2 : 5}
                        autoComplete="off" inputMode={name === 'guests' ? 'numeric' : 'text'}
                        value={field.state.value} onBlur={field.handleBlur}
                        onChange={(event: ChangeEvent<HTMLInputElement>) => field.handleChange(event.target.value)} />
                </FormField>}
            </form.Field>)}
        </div>
        <p>예약금 0원인 경우만 확인해요. 조건을 확인해도 바로 신청되지 않아요.</p>
        <div className="reserve-messenger-ai-preference-actions">
            <Button {...button} variant="primary" htmlType="submit" onClick={undefined}>조건 확인</Button>
            <Button {...button} variant="ghost-sm" htmlType="button" onClick={() => {
                form.reset(draft(criteria));
                review(criteria);
            }}>수정 취소</Button>
        </div>
    </form>;
}
