import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AssistantWatchPractice from './AssistantWatchPractice';

const change = (input, value) => fireEvent.change(input, { target: { value } });
const input = name => screen.getByRole('textbox', { name });
const press = name => fireEvent.click(screen.getByRole('button', { name }));
const choose = name => fireEvent.click(screen.getByRole('radio', { name }));
const result = () => screen.findByRole('region', { name: '모의 예약 결과 500건' });

beforeEach(() => {
    // jsdom은 화면 크기를 계산하지 않아 스크롤 영역과 목록 항목에만 합성 크기를 줘요.
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function () {
        return this.getAttribute('role') === 'region' ? 260 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
        return this.tagName === 'LI' ? 54 : 0;
    });
});
afterEach(() => vi.restoreAllMocks());

it('validates the simulated time range, guests and zero deposit, then restores the draft and focus', async () => {
    render(<AssistantWatchPractice />);
    const from = input('시작 시각');
    const until = input('종료 시각');
    const guests = input('인원(명)');
    const deposit = input('모의 예약금(원)');
    change(from, '24:00');
    change(guests, '21');
    change(deposit, '1000');
    press('모의 결과 보기');
    expect(await screen.findByText('18:00처럼 입력해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('1명부터 20명까지 입력해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('예약금이 0원일 때만 가능해요.')).toBeInTheDocument();
    expect(from).toHaveFocus();
    expect(screen.queryByRole('region', { name: /모의 예약 결과/ })).toBeNull();
    change(from, '19:00');
    change(until, '19:00');
    change(deposit, '0');
    change(guests, '4');
    press('모의 결과 보기');
    expect(await screen.findByText('시작보다 늦은 시각을 입력해 주세요.')).toBeInTheDocument();
    act(() => until.focus());
    change(until, '19:01');
    press('모의 결과 보기');
    const list = await result();
    expect(list).toHaveFocus();
    expect(list).toHaveTextContent('19:00');
    expect(list).not.toHaveTextContent('19:01');
    press('조건으로 돌아가기');
    expect(input('종료 시각')).toHaveFocus();
    expect(input('종료 시각')).toHaveValue('19:01');
    expect(input('인원(명)')).toHaveValue('4');
    press('계정 전환');
    expect(screen.getByText('연습 계정 B')).toBeInTheDocument();
    expect(input('종료 시각')).toHaveValue('20:00');
    expect(input('인원(명)')).toHaveValue('2');
});

it('uses the same 500 slots, updates the current view once, and unsubscribes while hidden', async () => {
    render(<AssistantWatchPractice start="results" />);
    const list = await result();
    await waitFor(() => expect(list.querySelector('[aria-setsize="500"]')).toBeInTheDocument());
    expect(list.querySelectorAll('li').length).toBeLessThan(50);
    const first = list.querySelector('li').textContent;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 31000 });
    fireEvent.scroll(list, { target: { scrollTop: 1800 } });
    await waitFor(() => expect(list.querySelector('[aria-posinset="1"]')).toBeNull());
    expect(list.querySelectorAll('li').length).toBeGreaterThan(0);
    fireEvent.scroll(list, { target: { scrollTop: 0 } });
    await waitFor(() => expect(list.querySelector('[aria-posinset="1"]')).toBeInTheDocument());
    choose('전체 목록');
    expect(list.querySelectorAll('li')).toHaveLength(500);
    expect(list.querySelector('li')).toHaveTextContent(first);
    press('빈자리 변동 보내기');
    expect(screen.getByRole('status')).toHaveTextContent('전체 목록 갱신 1회');
    expect(list.querySelector('li')).not.toHaveTextContent(first);
    choose('가상 목록');
    choose('예약 조건');
    press('빈자리 변동 보내기');
    expect(screen.getByRole('status')).toHaveTextContent('전체 목록 갱신 1회');
    choose('검색 결과');
    expect(await result()).toBe(list);
    press('빈자리 변동 보내기');
    expect(screen.getByRole('status')).toHaveTextContent('가상 목록 갱신 2회');
    press('계정 전환');
    expect(screen.getByRole('status')).toHaveTextContent('가상 목록 갱신 0회');
});
