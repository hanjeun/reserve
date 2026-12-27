import { Form } from 'antd';
import CollapsibleContent from '../../common/CollapsibleContent';
import { FormSelect, FormTimePicker } from '../../common';
import IconChoicePicker from '../../common/IconChoicePicker';
import { RESERVATION_SLOT_OPTIONS } from '../../../constants';
import { BOOKING_OPTIONS } from './questionOptions';
import { onboardingFieldRules, reservationApplies } from '../../../utils/storeOnboarding';
import InactiveReservationNotice from './InactiveReservationNotice';
import { useQuestionValues } from './questionValues';

export type BookingQuestionProps = { onEdit: (step: 'service') => void; personalRegistration?: boolean };
export type BookingValues = { reservationEnabled: boolean; bookingType: 'SLOT' | 'SESSION' | 'DAY' };

const bookingValues = ({ reservationEnabled, bookingType }: Partial<BookingValues>) => ({ reservationEnabled, bookingType });

export function BookingQuestion({ onEdit, personalRegistration = false }: BookingQuestionProps) {
    const values: BookingValues = useQuestionValues(bookingValues, personalRegistration);
    const enabled = reservationApplies(values);
    return <>
        {!enabled && <InactiveReservationNotice onEdit={onEdit} />}
        <div hidden={!enabled}>
            <Form.Item htmlFor={undefined} name="bookingType" label="예약 방식">
                <IconChoicePicker label="예약 방식" options={BOOKING_OPTIONS} showDescription />
            </Form.Item>
            <CollapsibleContent open={enabled && values.bookingType === 'SLOT'} keepMounted animateOnMount={false} data-onboarding-fields="slotInterval">
                <Form.Item label="시간 선택 간격" name="reservationSlotMinutes"
                    rules={onboardingFieldRules('reservationSlotMinutes', values)}>
                    <FormSelect options={RESERVATION_SLOT_OPTIONS} />
                </Form.Item>
            </CollapsibleContent>
            <CollapsibleContent open={enabled && values.bookingType === 'SESSION'} keepMounted animateOnMount={false} data-onboarding-fields="sessionTimes">
                <Form.Item label="회차 시각" name="sessionTimes"
                    rules={onboardingFieldRules('sessionTimes', values)}
                    extra="손님은 여기에 등록한 회차 중에서 선택해요.">
                    <FormTimePicker multiple placeholder="회차 시각 선택" />
                </Form.Item>
            </CollapsibleContent>
        </div>
    </>;
}
