import type { Meta, StoryObj } from '@storybook/react-vite';
import AssistantWatchPractice from './AssistantWatchPractice';

const meta = {
    title: '채팅/자동 예약 실습',
    component: AssistantWatchPractice,
    parameters: { controls: { disable: true } },
} satisfies Meta<typeof AssistantWatchPractice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Conditions: Story = { name: '예약 조건과 탭 복귀' };
export const Windowed: Story = { name: '가상 목록 500건', args: { start: 'results', list: 'virtual' } };
export const All: Story = { name: '전체 목록 500건', args: { start: 'results', list: 'all' } };
