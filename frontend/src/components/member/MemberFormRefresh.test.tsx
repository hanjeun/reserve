import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import useAuthStore from '../../store/useAuthStore';
import LocationTab from './LocationTab';
import NameTab from './NameTab';

const fixture = vi.hoisted(() => ({
    message: { success: vi.fn(), error: vi.fn() },
    memberService: { updateMember: vi.fn(), updateLocation: vi.fn() },
    get: vi.fn(),
}));
vi.mock('../../hooks', () => ({ useMessage: () => ({ message: fixture.message }) }));
vi.mock('../../services', () => ({ memberService: fixture.memberService }));
vi.mock('../../api/axios', () => ({ default: { get: fixture.get } }));
vi.mock('../../services/addressService', () => ({ searchMemberAddresses: async () => [], searchStoreAddresses: async () => [] }));

type Member = NonNullable<ReturnType<typeof useAuthStore.getState>['user']>;
const member: Member = {
    id: 14, role: 'USER', name: '처음 이름', email: 'member@example.test', status: 'ACTIVE',
    termsAgreed: true, marketingAgreed: false, emailNotificationEnabled: false,
};
const located = (index: number): Member => ({
    ...member, latitude: index, longitude: -index, locationAddress: `합성 주소 ${index}`,
    locationZipCode: `0000${index}`, locationAddressDetail: `테스트 ${index}호`,
});
const nameInput = () => screen.getByPlaceholderText<HTMLInputElement>('새 이름');
const addressInput = () => screen.getByRole<HTMLInputElement>('textbox', { name: '주소' });
const detailInput = () => screen.getByRole<HTMLInputElement>('textbox', { name: '상세주소' });
const edit = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const refresh = (next: Member) => act(() => useAuthStore.getState().updateUser(next));

function MemberForm({ location = false }: { location?: boolean }) {
    const user = useAuthStore(state => state.user);
    return location ? <LocationTab user={user} /> : <NameTab user={user} />;
}

beforeEach(() => {
    useAuthStore.getState().login(member);
    fixture.get.mockImplementation(async () => ({ member: useAuthStore.getState().user, refreshPossible: false }));
});

it('새로 받은 이름은 편집 전과 저장 완료 후에만 반영해요', async () => {
    render(<MemberForm />);
    refresh({ ...member, name: '조회 이름' });
    expect(nameInput().value).toBe('조회 이름');
    edit(nameInput(), '');
    refresh({ ...member, name: '늦은 조회' });
    expect(nameInput().value).toBe('');

    edit(nameInput(), '저장 이름');
    fixture.memberService.updateMember.mockResolvedValueOnce({ ...member, name: '저장 이름' });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(fixture.message.success).toHaveBeenCalledOnce());
    refresh({ ...member, name: '다음 조회' });
    expect(nameInput().value).toBe('다음 조회');
});

it('저장을 누른 뒤 입력한 새 이름은 이전 저장 응답으로 덮지 않아요', async () => {
    let finish!: (result: Member) => void;
    fixture.memberService.updateMember.mockImplementationOnce(() => new Promise<Member>(resolve => { finish = resolve; }));
    render(<MemberForm />);
    edit(nameInput(), '저장 이름');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(fixture.memberService.updateMember).toHaveBeenCalledExactlyOnceWith(member.id, { name: '저장 이름' }));
    edit(nameInput(), '작성 중');
    await act(async () => finish({ ...member, name: '저장 이름' }));
    expect(useAuthStore.getState().user?.name).toBe('저장 이름');
    expect(nameInput().value).toBe('작성 중');
});

it('저장된 위치와 같거나 편집 후 되돌리면 전송이나 성공 안내가 없고 상세주소 삭제는 저장해요', async () => {
    const saved = located(1);
    useAuthStore.getState().login(saved);
    const { container } = render(<MemberForm location />);
    const button = screen.getByRole('button', { name: '위치 저장' });
    await waitFor(() => expect(button).toBeDisabled());
    edit(detailInput(), '변경할 상세주소');
    expect(button).toBeEnabled();
    edit(detailInput(), `  ${saved.locationAddressDetail}  `);
    expect(button).toBeDisabled();
    await act(async () => { fireEvent.submit(container.querySelector('form')!); });
    expect(fixture.memberService.updateLocation).not.toHaveBeenCalled();
    expect(fixture.message.success).not.toHaveBeenCalled();

    fixture.memberService.updateLocation.mockResolvedValueOnce({ ...saved, locationAddressDetail: null });
    edit(detailInput(), '');
    fireEvent.click(button);
    await waitFor(() => expect(fixture.message.success).toHaveBeenCalledOnce());
    expect(fixture.memberService.updateLocation).toHaveBeenCalledExactlyOnceWith(saved.id, expect.objectContaining({ addressDetail: '' }));
    expect(button).toBeDisabled();
});

it('미편집 위치는 주소와 좌표를 함께 교체하고, 저장 대기 중 지운 상세주소는 유지해요', async () => {
    let finish!: (result: Member) => void;
    fixture.memberService.updateLocation.mockImplementationOnce(() => new Promise<Member>(resolve => { finish = resolve; }));
    useAuthStore.getState().login(located(1));
    render(<MemberForm location />);
    const next = located(2);
    refresh(next);
    expect(addressInput().value).toBe(next.locationAddress);
    expect(screen.getByText(next.locationZipCode!)).toBeDefined();
    expect(detailInput().value).toBe(next.locationAddressDetail);
    edit(detailInput(), '저장할 상세주소');
    fireEvent.click(screen.getByRole('button', { name: '위치 저장' }));
    await waitFor(() => expect(fixture.memberService.updateLocation).toHaveBeenCalledExactlyOnceWith(member.id, {
        latitude: next.latitude, longitude: next.longitude, address: next.locationAddress,
        zipCode: next.locationZipCode, addressDetail: '저장할 상세주소',
    }));
    edit(detailInput(), '');
    await act(async () => finish({ ...next, locationAddressDetail: '저장할 상세주소' }));
    await waitFor(() => expect(fixture.message.success).toHaveBeenCalledOnce());
    expect(detailInput().value).toBe('');
    expect(addressInput().value).toBe(next.locationAddress);
});

it('새 주소를 아직 선택하지 않았어도 검색 중인 입력은 지키고 이전 위치는 저장하지 않아요', async () => {
    render(<MemberForm location />);
    edit(addressInput(), '검색 중');
    refresh(located(1));
    expect(addressInput().value).toBe('검색 중');
    fireEvent.click(screen.getByRole('button', { name: '위치 저장' }));
    await screen.findByText('주소를 입력해주세요');
    expect(fixture.memberService.updateLocation).not.toHaveBeenCalled();
});

it('직접 지운 주소는 늦은 조회로 채우지 않아요', () => {
    useAuthStore.getState().login(located(1));
    render(<MemberForm location />);
    edit(addressInput(), '');
    refresh(located(2));
    expect(addressInput().value).toBe('');
});
