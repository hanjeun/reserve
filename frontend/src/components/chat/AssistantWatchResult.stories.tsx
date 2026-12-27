import type { Meta, StoryObj } from '@storybook/react-vite';
import { WatchExample } from '../../../.storybook/WatchExamples';
import { watchLabels } from './assistantWatchMachine';

const meta = {
    title: '채팅/자동 예약',
    component: WatchExample,
    args: { theme: 'light', surface: 'standard', state: 'WAITING', selector: false },
    argTypes: {
        state: { name: '신청 상태', control: 'select', options: Object.keys(watchLabels) },
        theme: { name: '테마', control: 'radio', options: ['light', 'dark'] },
        surface: { name: '표면', control: 'radio', options: ['standard', 'glass'] },
        selector: { control: false },
    },
} satisfies Meta<typeof WatchExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = { name: '빈자리 확인과 중지' };
export const Pending: Story = { name: '승인 대기', args: { state: 'PENDING', theme: 'dark' } };
export const Confirmed: Story = { name: '예약 확정', args: { state: 'CONFIRMED', surface: 'glass' } };
export const Uncertain: Story = { name: '결과 확인 필요', args: { state: 'CHECK_RESULT' } };
export const Period: Story = { name: '통계 기간 선택', args: { selector: true, surface: 'glass' } };
