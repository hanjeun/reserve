import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Form } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReservationPanel, TimeSlotPicker } from '../../components/reservation/StoreReservationPanel';

const api = vi.hoisted(() => ({ get: vi.fn() }));
let queryClient;
beforeEach(() => { queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
function QueryHarness({ children }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
const render = ui => renderUi(ui, { wrapper: QueryHarness });
afterEach(async () => {
    cleanup();
    queryClient.clear();
    // 언마운트 뒤에도 남는 Form.Item의 10ms 콜백은 jsdom 정리 전에 실행한다.

    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
});
vi.mock('../../api/axios', () => ({ default: api }));
vi.mock('../../components/common/icons', () => ({
    PlusOutlined: () => null, MinusOutlined: () => null, ClockCircleOutlined: () => null,
    CreditCardOutlined: () => null, FieldTimeOutlined: () => null, ThunderboltOutlined: () => null,
    RollbackOutlined: () => null, HourglassOutlined: () => null, TeamOutlined: () => null,
    StarFilled: () => null, EnvironmentOutlined: () => null, MessageOutlined: () => null,
}));
vi.mock('../../components/common', async () => ({
    Button: (await import('../../components/common/Button')).default,
    Bone: () => <div />,
    PageContainer: () => null, FormTextArea: () => null, FavoriteButton: () => null,
    Badge: () => null, KakaoMap: () => null, StoreDetailSkeleton: () => null,
    DataState: ({ state = 'empty', title, error, onRetry }) => (
        <section role={state === 'error' ? 'alert' : undefined} data-error-status={error?.status}>
            <span>{title}</span>
            {onRetry && <button type="button" onClick={onRetry}>다시 불러오기</button>}
        </section>
    ),
}));
vi.mock('../../components/store', () => ({ BookingCalendar: () => null }));
vi.mock('../../components/review', () => ({ ReviewList: () => null }));
vi.mock('../../hooks', () => ({
    useStoreData: vi.fn(), useMessage: vi.fn(), usePayment: vi.fn(), useWindowWidth: vi.fn(),
    useStoreDetailActions: vi.fn(), useStoreImageHint: vi.fn(),
}));
vi.mock('../../utils', () => ({ getDetailImageUrl: value => value }));

const store = { id: 12, bookingType: 'SLOT' };
const dateA = dayjs('2026-10-01');
const dateB = dayjs('2026-10-02');
const editingReservation = { id: 91, storeId: 12, reservationDate: '2026-10-01', reservationTime: '10:00:00' };
const slot = (time = '10:00', available = true) => ({ time, available });
const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const fakeForm = () => ({ getFieldValue: vi.fn(), setFields: vi.fn() });
const picker = props => <Form><Form.Item><TimeSlotPicker store={store} dateValue={dateA} {...props} /></Form.Item></Form>;

function PanelHarness({ initialTime, onForm, onFinish, bookingType = 'SLOT', initialDate = dateA, editingReservation: editing }) {
    const [form] = Form.useForm();
    useEffect(() => {
        form.setFieldsValue({ reservationDate: initialDate, reservationTime: initialTime });
        onForm(form);
    }, [form, initialTime, initialDate, onForm]);
    return <ReservationPanel store={{ ...store, bookingType }} form={form} onFinish={onFinish} isPC={false} isEditMode editingReservation={editing} />;
}

function BookingDraftHarness({ draft, consume, onForm, onFinish }) {
    const [form] = Form.useForm();
    useEffect(() => { onForm(form); }, [form, onForm]);
    return <ReservationPanel store={store} form={form} onFinish={onFinish} bookingDraft={draft} consumeBookingDraft={consume} />;
}

describe('time slot lookup and submission boundaries', () => {
    beforeEach(() => api.get.mockReset());

    it.each([403, 429, 503])('preserves HTTP %s for the shared failure state without rendering response text', async status => {
        api.get.mockRejectedValueOnce(Object.assign(new Error('private response trace'), { status }));
        render(picker({ form: fakeForm() }));
        expect(await screen.findByRole('alert')).toHaveAttribute('data-error-status', String(status));
        expect(screen.queryByText('private response trace')).not.toBeInTheDocument();
        expect(api.get).toHaveBeenCalledOnce();
    });

    it('separates successful no-slot results from lookup failure', async () => {
        api.get.mockResolvedValue([]);
        render(picker({ form: fakeForm() }));
        expect(await screen.findByText('예약 가능한 시간이 없어요')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '다시 불러오기' })).not.toBeInTheDocument();
    });

    it('clears a failed prefilled time and retries only the current date', async () => {
        api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([slot()]);
        const form = fakeForm();
        const onChange = vi.fn();
        render(picker({ form, value: '10:00', onChange }));
        expect(await screen.findByRole('alert')).toHaveTextContent('예약 가능한 시간을 불러오지 못했어요');
        expect(form.setFields).toHaveBeenCalledWith([{ name: 'reservationTime', value: undefined, errors: [] }]);
        expect(screen.queryByText('예약 가능한 시간이 없어요')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        fireEvent.click(await screen.findByRole('button', { name: '10:00' }));
        expect(onChange).toHaveBeenCalledWith('10:00');
        expect(api.get).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ params: { storeId: 12, date: '2026-10-01' } }));
    });

    it('does not auto-fill a DAY time from the previous date while the next date is pending', async () => {
        const next = deferred();
        api.get.mockResolvedValueOnce([slot()]).mockReturnValueOnce(next.promise);
        const onChange = vi.fn();
        const form = fakeForm();
        const dayStore = { ...store, bookingType: 'DAY' };
        const rendered = render(picker({ store: dayStore, form, onChange }));
        await waitFor(() => expect(onChange).toHaveBeenCalledWith('10:00'));
        onChange.mockClear();
        rendered.rerender(picker({ store: dayStore, dateValue: dateB, form, onChange }));
        expect(screen.getByRole('status', { name: '예약 가능한 시간을 불러오는 중' })).toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();
        expect(form.setFields).toHaveBeenCalledWith([{ name: 'reservationTime', value: undefined, errors: [] }]);
        await act(async () => next.resolve([slot('11:00')]));
        await waitFor(() => expect(onChange).toHaveBeenCalledWith('11:00'));
        expect(onChange).not.toHaveBeenCalledWith('10:00');
    });

    it('ignores late failures for an older date without clearing the current selection', async () => {
        const old = deferred();
        api.get.mockReturnValueOnce(old.promise).mockResolvedValueOnce([slot('11:00')]);
        const form = fakeForm();
        const rendered = render(picker({ form }));
        rendered.rerender(picker({ dateValue: dateB, form }));
        expect(await screen.findByRole('button', { name: '11:00' })).toBeInTheDocument();
        form.setFields.mockClear();
        await act(async () => old.reject(new Error('old date failed')));
        expect(screen.getByRole('button', { name: '11:00' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(form.setFields).not.toHaveBeenCalled();
        expect(api.get.mock.calls[0][1].signal.aborted).toBe(true);
    });

    it('ignores late successes for a previous date', async () => {
        const old = deferred();
        api.get.mockReturnValueOnce(old.promise).mockResolvedValueOnce([slot('11:00')]);
        const rendered = render(picker({ form: fakeForm() }));
        rendered.rerender(picker({ dateValue: dateB, form: fakeForm() }));
        expect(await screen.findByRole('button', { name: '11:00' })).toBeInTheDocument();
        await act(async () => old.resolve([slot('10:00')]));
        expect(screen.queryByRole('button', { name: '10:00' })).not.toBeInTheDocument();
    });

    it('never auto-fills a server-closed DAY slot', async () => {
        api.get.mockResolvedValue([slot('10:00', false)]);
        const onChange = vi.fn();
        render(picker({ store: { ...store, bookingType: 'DAY' }, form: fakeForm(), onChange }));
        expect(await screen.findByText('이 날은 예약이 마감됐어요')).toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('preserves a valid edit prefill but clears a server-rejected one', async () => {
        api.get.mockResolvedValue([slot()]);
        const form = fakeForm();
        form.getFieldValue.mockReturnValue('10:00');
        const rendered = render(picker({ form, value: '10:00' }));
        expect(await screen.findByRole('button', { name: '10:00' })).toBeInTheDocument();
        expect(form.setFields).not.toHaveBeenCalled();
        form.getFieldValue.mockReturnValue('09:00');
        rendered.rerender(picker({ form, dateValue: dateB, value: '09:00' }));
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(form.setFields).toHaveBeenCalledWith([{ name: 'reservationTime', value: undefined, errors: [] }]));
    });

    it('blocks prefilled form submission during lookup and failure, then permits a fresh available selection', async () => {
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([slot()]);
        let form;
        const onForm = value => { form = value; };
        const onFinish = vi.fn();
        render(<PanelHarness initialTime="10:00" onForm={onForm} onFinish={onFinish} />);
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
        let validation;
        await act(async () => { validation = await form.validateFields(['reservationTime']).catch(error => error); });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 확인하는 중이에요. 잠시 후 다시 시도해 주세요.');
        expect(onFinish).not.toHaveBeenCalled();
        await act(async () => pending.reject(new Error('offline')));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        await act(async () => { validation = await form.validateFields(['reservationTime']).catch(error => error); });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 다시 불러와 주세요.');
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        fireEvent.click(await screen.findByRole('button', { name: '10:00' }));
        await act(async () => { validation = await form.validateFields(['reservationTime']); });
        expect(validation.reservationTime).toBe('10:00');
    });

    it('retains required time validation after a successful lookup', async () => {
        api.get.mockResolvedValue([slot()]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness onForm={onForm} onFinish={vi.fn()} />);
        await screen.findByRole('button', { name: '10:00' });
        let validation;
        await act(async () => { validation = await form.validateFields(['reservationTime']).catch(error => error); });
        expect(validation.errorFields[0].errors).toContain('시간을 선택해주세요.');
    });

    it.each([3, 1])('fills a draft only after confirming fresh capacity of %i', async remainingCapacity => {
        const availability = deferred();
        api.get.mockReturnValue(availability.promise);
        let form;
        const getForm = value => { form = value; };
        const consume = vi.fn();
        const onFinish = vi.fn();
        const draft = { storePublicId: 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5', date: '2099-12-05', time: '11:00', guests: 2,
            expiresAt: Date.now() + 60_000 };
        render(<BookingDraftHarness draft={draft} consume={consume} onForm={getForm} onFinish={onFinish} />);
        await waitFor(() => expect(form.getFieldValue('reservationDate')?.format('YYYY-MM-DD')).toBe(draft.date));
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        await act(async () => { availability.resolve([{ ...slot('11:00'), remainingCapacity }]); });
        await waitFor(() => expect(consume).toHaveBeenCalledOnce());
        if (remainingCapacity >= draft.guests) {
            expect(form.getFieldValue('reservationTime')).toBe('11:00');
            expect(form.getFieldValue('guestCount')).toBe(2);
        } else {
            expect(form.getFieldValue('reservationTime')).toBeUndefined();
            expect(form.getFieldError('reservationTime')).toContain('빈자리가 바뀌었어요. 예약 시간을 다시 선택해주세요.');
        }
        expect(onFinish).not.toHaveBeenCalled();
    });

    it('auto-fills an available DAY slot without leaving a lookup validation error', async () => {
        api.get.mockResolvedValue([slot()]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness onForm={onForm} onFinish={vi.fn()} bookingType="DAY" />);
        expect(await screen.findByText('이 가게는 날짜만 선택하면 돼요')).toBeInTheDocument();
        await waitFor(() => expect(form.getFieldValue('reservationTime')).toBe('10:00'));
        await waitFor(() => expect(form.isFieldValidating('reservationTime')).toBe(false));
        expect(form.getFieldError('reservationTime')).toEqual([]);
        let values;
        await act(async () => { values = await form.validateFields(['reservationTime']); });
        expect(values.reservationTime).toBe('10:00');
    });

    it('preserves and submits the original edit time when its own reservation fills public capacity', async () => {
        api.get.mockResolvedValue([slot('10:00', false), slot('11:00', false)]);
        let form;
        const onForm = value => { form = value; };
        const onFinish = vi.fn();
        render(<PanelHarness initialTime="10:00" editingReservation={editingReservation} onForm={onForm} onFinish={onFinish} />);
        expect(await screen.findByRole('button', { name: '10:00' })).toBeEnabled();
        expect(screen.queryByRole('button', { name: '11:00' })).not.toBeInTheDocument();
        expect(form.getFieldValue('reservationTime')).toBe('10:00');
        expect(screen.getByText(/기존 예약 시간이에요/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '예약 변경하기' }));
        await waitFor(() => expect(onFinish).toHaveBeenCalledWith(expect.objectContaining({ reservationTime: '10:00', reservationDate: dateA })));
    });

    it.each([
        ['another date', { initialDate: dateB, editing: editingReservation }],
        ['another store', { initialDate: dateA, editing: { ...editingReservation, storeId: 99 } }],
        ['another original time', { initialDate: dateA, editing: { ...editingReservation, reservationTime: '09:00:00' } }],
    ])('does not grant the edit capacity exception for %s', async (_, context) => {
        api.get.mockResolvedValue([slot('10:00', false)]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" initialDate={context.initialDate} editingReservation={context.editing} onForm={onForm} onFinish={vi.fn()} />);
        expect(await screen.findByText('이 날은 예약이 마감됐어요')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '10:00' })).not.toBeInTheDocument();
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        let validation;
        await act(async () => {
            form.setFields([{ name: 'reservationTime', value: '10:00', errors: [] }]);
            validation = await form.validateFields(['reservationTime']).catch(error => error);
        });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 다시 선택해주세요.');
    });

    it('rejects the original edit time when the server no longer returns that slot', async () => {
        api.get.mockResolvedValue([slot('11:00')]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" editingReservation={editingReservation} onForm={onForm} onFinish={vi.fn()} />);
        await screen.findByRole('button', { name: '11:00' });
        expect(screen.queryByRole('button', { name: '10:00' })).not.toBeInTheDocument();
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        let validation;
        await act(async () => {
            form.setFields([{ name: 'reservationTime', value: '10:00', errors: [] }]);
            validation = await form.validateFields(['reservationTime']).catch(error => error);
        });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 다시 선택해주세요.');
    });

    it('never grants the original edit exception while lookup is pending or failed', async () => {
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" editingReservation={editingReservation} onForm={onForm} onFinish={vi.fn()} />);
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
        let validation;
        await act(async () => { validation = await form.validateFields(['reservationTime']).catch(error => error); });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 확인하는 중이에요. 잠시 후 다시 시도해 주세요.');
        await act(async () => {
            pending.reject(new Error('offline'));
            await pending.promise.catch(() => {});
        });
        await waitFor(() => expect(form.getFieldValue('reservationTime')).toBeUndefined());
        await act(async () => {
            form.setFields([{ name: 'reservationTime', value: '10:00', errors: [] }]);
            validation = await form.validateFields(['reservationTime']).catch(error => error);
        });
        expect(validation.errorFields[0].errors).toContain('예약 가능한 시간을 다시 불러와 주세요.');
    });

    it('enforces the remaining guest limit and retires a slot when it fills during a refresh', async () => {
        const available = { ...slot(), remainingCapacity: 2 };
        const full = { ...slot('10:00', false), remainingCapacity: 0 };
        api.get.mockResolvedValueOnce([available]).mockResolvedValueOnce([full]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" onForm={onForm} onFinish={vi.fn()} />);
        const time = await screen.findByRole('button', { name: '10:00' });
        expect(time).toHaveAttribute('aria-pressed', 'true');
        const add = screen.getByRole('button', { name: '인원 늘리기' });
        fireEvent.click(add);
        expect(form.getFieldValue('guestCount')).toBe(2);
        expect(add).toBeDisabled();
        let validation;
        await act(async () => {
            form.setFieldValue('guestCount', 3);
            validation = await form.validateFields(['guestCount']).catch(error => error);
        });
        expect(validation.errorFields[0].errors).toContain('최대 2명까지 예약할 수 있어요.');

        await act(async () => { await queryClient.invalidateQueries({ queryKey: ['reservations'] }); });
        await waitFor(() => expect(time).toBeDisabled());
        expect(time).toBeInTheDocument();
        expect(time).toHaveAttribute('aria-hidden', 'true');
        expect(time.style.animation).toContain('reserve-time-slot-exit');
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        expect(await screen.findByText('이 날은 예약이 마감됐어요')).toBeInTheDocument();
        expect(time).not.toBeInTheDocument();
    });

    it.each(['SLOT', 'SESSION'])('%s 선택과 재조회 중 시간 버튼과 키보드 초점을 유지해요', async bookingType => {
        const next = deferred();
        api.get.mockResolvedValueOnce([slot(), slot('11:00')]).mockReturnValueOnce(next.promise);
        const form = fakeForm();
        const onChange = vi.fn();
        const props = { form, onChange, store: { ...store, bookingType } };
        const view = render(picker({ ...props, value: '10:00' }));
        const time = await screen.findByRole('button', { name: '11:00' });
        expect(api.get).toHaveBeenCalledWith('/api/reservations/availability',
            expect.objectContaining({ params: { storeId: store.id, date: '2026-10-01' } }));
        const first = screen.getByRole('button', { name: '10:00' });
        expect(first).toHaveClass('rsv-selected');
        expect(time).not.toHaveClass('rsv-selected');
        const entry = time.style.animation;
        time.focus();
        fireEvent.click(time);
        expect(onChange).toHaveBeenCalledExactlyOnceWith('11:00');
        view.rerender(picker({ ...props, value: '11:00' }));
        expect(first).not.toHaveClass('rsv-selected');
        expect(time).toHaveClass('rsv-time-pill', 'rsv-selected');
        expect(screen.getByRole('button', { name: '11:00' })).toBe(time);
        expect(time).toHaveFocus();
        expect(time).toHaveAttribute('aria-pressed', 'true');
        let refresh;
        act(() => { refresh = queryClient.invalidateQueries({ queryKey: ['reservations'] }); });
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole('status', { name: '예약 가능한 시간을 불러오는 중' })).not.toBeInTheDocument();
        expect(time).toHaveFocus();
        await act(async () => { next.resolve([slot(), slot('11:00')]); await refresh; });
        expect(screen.getByRole('button', { name: '11:00' })).toBe(time);
        expect(time).toHaveClass('rsv-selected');
        expect(time.style.animation).toBe(entry);
        expect(time).toHaveFocus();
    });

    it('omits entry and exit motion when reduced motion is enabled', async () => {
        const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
            matches: query === '(prefers-reduced-motion: reduce)', media: query,
            addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
        }));
        try {
            api.get.mockResolvedValueOnce([slot()]).mockResolvedValueOnce([slot('10:00', false)]);
            render(picker({ form: fakeForm() }));
            const time = await screen.findByRole('button', { name: '10:00' });
            expect(time.style.animation).toBe('none');
            await act(async () => { await queryClient.invalidateQueries({ queryKey: ['reservations'] }); });
            expect(await screen.findByText('이 날은 예약이 마감됐어요')).toBeInTheDocument();
            expect(api.get).toHaveBeenCalledTimes(2);
            expect(time).not.toBeInTheDocument();
        } finally {
            media.mockRestore();
        }
    });

    it('does not allow an edit prefill for a slot with explicit zero remaining places', async () => {
        api.get.mockResolvedValue([{ ...slot('10:00', false), remainingCapacity: 0 }]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" editingReservation={editingReservation} onForm={onForm} onFinish={vi.fn()} />);
        await screen.findByText('이 날은 예약이 마감됐어요');
        expect(form.getFieldValue('reservationTime')).toBeUndefined();
        expect(screen.queryByRole('button', { name: '10:00' })).not.toBeInTheDocument();
    });

    it('retains a DAY edit original slot even when it fills public capacity', async () => {
        api.get.mockResolvedValue([slot('10:00', false)]);
        let form;
        const onForm = value => { form = value; };
        render(<PanelHarness initialTime="10:00" editingReservation={editingReservation} onForm={onForm} onFinish={vi.fn()} bookingType="DAY" />);
        expect(await screen.findByText('기존 예약 날짜를 선택했어요')).toBeInTheDocument();
        expect(form.getFieldValue('reservationTime')).toBe('10:00');
        let values;
        await act(async () => { values = await form.validateFields(['reservationTime']); });
        expect(values.reservationTime).toBe('10:00');
    });
});

describe('reservation edit lookup failure', () => {
    beforeEach(() => api.get.mockReset());

    function EditErrorHarness({ onRetry }) {
        const [form] = Form.useForm();
        return (
            <ReservationPanel store={store} form={form} onFinish={vi.fn()} isPC={false} isEditMode
                editingReservation={null} editLoadError={new Error('offline')} onRetryEditLoad={onRetry} />
        );
    }

    it('shows a retry in place of an unfilled edit form when the reservation lookup fails', () => {
        const onRetry = vi.fn();
        render(<EditErrorHarness onRetry={onRetry} />);

        expect(screen.getByRole('alert')).toHaveTextContent('변경할 예약 정보를 불러오지 못했어요.');
        // 채워지지 않은 폼과 제출 버튼이 없어야 한다 — 누르면 새 예약처럼 보인다.
        expect(screen.queryByRole('button', { name: '예약 변경하기' })).not.toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        expect(onRetry).toHaveBeenCalledOnce();
    });
});

describe('reservation date field schedule placement', () => {
    function SchedulePanelHarness() {
        const [form] = Form.useForm();
        return <ReservationPanel store={{ ...store, openDate: '2026-09-01', closeDate: '2026-12-31', closedDays: [6, 7], maxAdvanceBookingDays: 30 }} form={form} onFinish={vi.fn()} isPC={false} />;
    }

    it('leaves the date field free of operating-period and closure helper copy', () => {
        const { container } = render(<SchedulePanelHarness />);
        expect(screen.getByText('예약 날짜')).toBeInTheDocument();
        expect(container.querySelector('.ant-form-item-extra')).toBeNull();
        expect(screen.queryByText(/매주 토·일/)).toBeNull();
        expect(screen.queryByText(/2026-09-01/)).toBeNull();
        expect(screen.queryByText(/30일 이내/)).toBeNull();
    });
});
