import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Privacy from './Privacy';

const state = vi.hoisted(() => ({ policies: [] }));
vi.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey: key }) => {
    const index = key[1] === 'chatRetentionPolicy' ? 0 : key[1] === 'waitingRetentionPolicy' ? 1
        : key[0] === 'store-news' ? 3 : key[2] === 'config' ? 4 : 2;
    return state.policies[index];
} }));
vi.mock('../../hooks/useDocumentTitle', () => ({ default: () => {} }));
vi.mock('../../components/common', async () => ({
    DataState: (await import('../../components/common/DataState')).default,
    PageContainer: ({ children }) => <main>{children}</main>,
}));

beforeEach(() => {
    state.policies = Array.from({ length: 5 }, () => ({ data: { enabled: true }, isError: false, isFetching: false,
        refetch: vi.fn().mockResolvedValue({}) }));
});
const show = () => render(<MemoryRouter><Privacy /></MemoryRouter>);

it('connects marketing and location notices to choices, actual recipients and rights', () => {
    show();
    const marketing = document.getElementById('marketing');
    expect(marketing).toHaveTextContent('동의 철회 또는 회원 탈퇴 시까지');
    expect(marketing).toHaveTextContent('동의하지 않아도 가입·예약');
    expect(marketing).toHaveTextContent('이메일 마케팅 수신');
    expect(marketing).toHaveTextContent('새 주소의 소유가 확인될 때까지 광고와 수신동의 확인 메일을 보류');
    expect(marketing).toHaveTextContent('주소 변경이나 수신동의 확인으로 동의일이 바뀌지 않습니다.');
    expect(document.getElementById('location')).toHaveTextContent('계정에 저장한 주소와 좌표는 별도로 관리');
    expect(screen.getByText(/가게에 보내는 예약 안내 메일/)).toHaveTextContent('이메일 주소');
    expect(screen.getByText(/법정대리인도/)).toHaveTextContent('동의 철회');
    for (const processor of ['Resend', 'Sentry', 'OpenAI']) expect(screen.getByText(processor)).toBeInTheDocument();
});

it('distinguishes address providers from the visitor location used for sorting', () => {
    show();
    expect(screen.getByText(/행정안전부에/)).toHaveTextContent('회원 위치 설정에는 카카오');
    expect(screen.getByText(/회원이 저장한 위치를/)).toHaveTextContent('방문 기록이나 공유한 링크');
    expect(screen.getByText('주소 검색과 가게 거리순 정렬')).toBeInTheDocument();
});

it('distinguishes renewable photo copies from document and server retention', () => {
    show();
    const cache = screen.getByText(/사진은 최대 90일, 문서는 최대 7일/);
    expect(cache).toHaveTextContent('권한을 확인하고 사진을 복호화하면');
    expect(cache).toHaveTextContent('문서의 기한과 서버 원본의 보관 기간은 연장되지 않습니다');
});

it('uses the verified dispute committee, prosecution and police contact destinations', () => {
    show();
    expect(screen.getByRole('link', { name: 'kopico.go.kr' })).toHaveAttribute('href', 'https://kopico.go.kr/main/main.do');
    expect(screen.getByText('공소청')).toBeInTheDocument();
    for (const number of ['118', '1833-6972', '1301', '182']) {
        const phone = screen.getByRole('link', { name: number });
        expect(phone).toHaveAttribute('href', `tel:${number}`);
        expect(phone).toHaveAttribute('data-tone', 'accent');
        expect(phone.style.color).toBe('');
    }
    expect(screen.getByRole('link', { name: 'privacy.kisa.or.kr' })).not.toHaveAttribute('data-tone');
    expect(screen.getByRole('link', { name: 'ecrm.police.go.kr' })).toHaveAttribute('href', 'https://ecrm.police.go.kr/');
    expect(screen.queryByText('대검찰청 사이버범죄수사단')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'koprc.go.kr' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('reports simultaneous policy failures once, retains available policy text and retries the failed reads', async () => {
    state.policies[0].data = { noticePublishedAt: '2026-10-01T00:00:00Z', effectiveAt: '2026-10-08T00:00:00Z' };
    for (const index of [0, 2, 3, 4]) Object.assign(state.policies[index], { isError: true, error: { status: 503 } });
    show();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('최신 개인정보 안내를 확인하지 못했어요.');
    expect(screen.getByRole('alert')).toHaveTextContent('서버에서 요청을 처리하지 못했어요.');
    expect(screen.getByText(/보존기간 변경 고지:/)).toBeInTheDocument();
    expect(screen.getByText('피드·가게 소식의 공개 정보와 보관')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
    for (const [index, policy] of state.policies.entries()) expect(policy.refetch).toHaveBeenCalledTimes(index === 1 ? 0 : 1);
});
