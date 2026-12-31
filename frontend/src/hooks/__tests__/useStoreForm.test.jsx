import React from 'react';
import { act, renderHook, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStoreForm } from '../useStoreForm';
import useStoreDraftPreferences from '../useStoreDraftPreferences';
import useAuthStore from '../../store/useAuthStore';
import { readStoreDraft, saveStoreDraft } from '../../utils/storeDraftStorage';
import { readRegistrationNavigation, rememberRegistrationNavigation } from '../../utils/storeRegistrationNavigation';
import { storeService } from '../../services';

const confirmDraft = vi.hoisted(() => vi.fn());

vi.mock('../useMessage', async importOriginal => {
    const { default: useMessage } = await importOriginal();
    return { default: function useTestMessage() {
        return { ...useMessage(), confirm: confirmDraft };
    } };
});

vi.mock('../../utils/storeDraftStorage', async (importOriginal) => ({
    ...(await importOriginal()),
    deleteStoreDraft: vi.fn().mockResolvedValue(undefined),
    fingerprintStoreDraftBase: vi.fn(() => 'base'),
    hydrateDraftImages: vi.fn(() => ({ files: [], objectUrls: [] })),
    hydrateStoreFormValues: vi.fn((values) => values),
    makeStoreDraftKey: vi.fn(({ userId, mode, storeId }) => (
        userId == null ? null : `member:${userId}:store:${mode}:${storeId ?? 'new'}`
    )),
    purgeExpiredStoreDrafts: vi.fn().mockResolvedValue(0),
    readStoreDraft: vi.fn().mockResolvedValue(null),
    saveStoreDraft: vi.fn().mockResolvedValue({ savedAt: 1 }),
}));

vi.mock('../../utils/form', () => ({ buildStoreFormData: vi.fn(() => new FormData()) }));
vi.mock('../../utils/storeRegistrationNavigation', async importOriginal => ({
    ...(await importOriginal()),
    readRegistrationNavigation: vi.fn(),
    rememberRegistrationNavigation: vi.fn(),
}));

vi.mock('../../services', async (importOriginal) => ({
    ...(await importOriginal()),
    storeService: { createStore: vi.fn().mockResolvedValue({}), updateStore: vi.fn().mockResolvedValue({}) },
}));

const form = {
    getFieldsValue: vi.fn(() => ({ name: '테스트 가게' })),
    setFieldsValue: vi.fn(),
};

const wrapper = ({ children, initialEntries }) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
        <QueryClientProvider client={client}>
            <AntApp>
                <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
            </AntApp>
        </QueryClientProvider>
    );
};
beforeEach(() => { readRegistrationNavigation.mockReset(); });

describe('useStoreForm draft scheduling', () => {
    async function expectSaveNotice() {
        await act(async () => { await vi.dynamicImportSettled(); });
        expect(screen.getByRole('alert')).toHaveTextContent('임시저장했어요.');
    }

    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        useAuthStore.setState({
            user: { id: 7, role: 'BUSINESS' },
            isLoggedIn: true,
        });
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
    });

    it('기존 가게의 미설정 이용 시간은 수정 화면에서 60분으로 시작해요', async () => {
        form.setFieldsValue.mockClear();
        renderHook(() => useStoreForm({ form, mode: 'edit', storeId: 12,
            initialData: { id: 12, name: '기존 가게', serviceDurationMinutes: 0 } }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({ serviceDurationMinutes: 60 }));
    });
    it('saves after one second of idle time', async () => {
        const { result } = renderHook(() => useStoreForm({ form }), { wrapper });

        act(() => result.current.handleValuesChange());
        await act(async () => { vi.advanceTimersByTime(999); });
        expect(saveStoreDraft).not.toHaveBeenCalled();

        await act(async () => {
            vi.advanceTimersByTime(1);
            await Promise.resolve();
        });
        expect(saveStoreDraft).toHaveBeenCalledTimes(1);
    });

    it('flushes within five seconds while input keeps changing', async () => {
        const { result } = renderHook(() => useStoreForm({ form }), { wrapper });

        act(() => result.current.handleValuesChange());
        for (let elapsed = 900; elapsed <= 4500; elapsed += 900) {
            await act(async () => { vi.advanceTimersByTime(900); });
            act(() => result.current.handleValuesChange());
        }
        expect(saveStoreDraft).not.toHaveBeenCalled();

        await act(async () => {
            vi.advanceTimersByTime(500);
            await Promise.resolve();
        });
        expect(saveStoreDraft).toHaveBeenCalledTimes(1);
    });

    it('페이지를 숨긴 뒤 바로 나갔다가 돌아와도 같은 내용을 한 번만 저장해요', async () => {
        const first = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { first.result.current.handleValuesChange(); });
        act(() => window.dispatchEvent(new Event('pagehide')));
        first.unmount();
        const snapshot = rememberRegistrationNavigation.mock.lastCall[1];
        await act(async () => { await Promise.resolve(); });
        expect(saveStoreDraft).toHaveBeenCalledTimes(1);
        readRegistrationNavigation.mockReturnValue(snapshot);
        const back = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(back.result.current.draftState).toMatchObject({ status: 'saved', savedAt: 1 });
        expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
        back.unmount();
        await act(async () => { await Promise.resolve(); });
        expect(saveStoreDraft).toHaveBeenCalledTimes(1);
    });

    it('이탈 직후 돌아와 새로 입력한 내용은 이전 저장이 끝난 뒤 순서대로 저장해요', async () => {
        let finish;
        saveStoreDraft.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        let name = '나가기 전';
        const editor = { ...form, getFieldsValue: () => ({ name }) };
        const first = renderHook(() => useStoreForm({ form: editor }), { wrapper });
        await act(async () => { first.result.current.handleValuesChange(); });
        first.unmount();
        readRegistrationNavigation.mockReturnValue(rememberRegistrationNavigation.mock.lastCall[1]);
        const back = renderHook(() => useStoreForm({ form: editor }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(back.result.current.draftState.status).toBe('saving');
        name = '돌아온 뒤';
        act(() => back.result.current.handleValuesChange());
        await act(async () => { vi.advanceTimersByTime(1000); });
        expect(saveStoreDraft).toHaveBeenCalledTimes(1);
        await act(async () => { finish({ savedAt: 2 }); });
        expect(saveStoreDraft).toHaveBeenCalledTimes(2);
        expect(saveStoreDraft.mock.calls.map(([snapshot]) => snapshot.values.name)).toEqual(['나가기 전', '돌아온 뒤']);
        expect(back.result.current.draftState).toMatchObject({ status: 'saved', savedAt: 1 });
    });

    it('화면을 나갈 때 저장이 실패하면 돌아온 초안의 이탈 경고와 다시 저장할 기회를 유지해요', async () => {
        saveStoreDraft.mockRejectedValueOnce(new Error('저장 실패'));
        const first = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { first.result.current.handleValuesChange(); });
        first.unmount();
        readRegistrationNavigation.mockReturnValue(rememberRegistrationNavigation.mock.lastCall[1]);
        await act(async () => { await Promise.resolve(); });
        const back = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
        await act(async () => { await back.result.current.saveDraftNow(); });
        expect(saveStoreDraft).toHaveBeenCalledTimes(2);
        expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    });

    it('cancels pending automatic writes and does not flush on pagehide or unmount after disabling', async () => {
        const preference = renderHook(() => useStoreDraftPreferences(useAuthStore(state => state.user)));
        const draft = renderHook(() => useStoreForm({ form }), { wrapper });
        act(() => draft.result.current.handleValuesChange());
        act(() => preference.result.current.setAutoSaveEnabled(false));
        await act(async () => { vi.advanceTimersByTime(5000); });
        act(() => window.dispatchEvent(new Event('pagehide')));
        draft.unmount();
        await act(async () => { await Promise.resolve(); });
        expect(saveStoreDraft).not.toHaveBeenCalled();
    });

    it('retains draft restoration and manual photo saves while automatic saving is disabled', async () => {
        localStorage.setItem('reserve:store-draft:auto-save:member:7', 'false');
        const { result } = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(readStoreDraft).toHaveBeenCalledWith('member:7:store:create:new');
        const photo = { uid: 'photo', originFileObj: new File(['photo'], '사진.png', { type: 'image/png' }) };
        act(() => result.current.handleMainImageChange({ fileList: [photo] }));
        act(() => result.current.handleValuesChange());
        await act(async () => { vi.advanceTimersByTime(5000); });
        expect(saveStoreDraft).not.toHaveBeenCalled();
        await act(async () => { await result.current.saveDraftNow(); });
        await expectSaveNotice();
        expect(saveStoreDraft).toHaveBeenCalledWith(expect.objectContaining({
            key: 'member:7:store:create:new', mainImage: [photo], values: { name: '테스트 가게' },
        }));
        expect(result.current.draftState).toMatchObject({ status: 'saved', autoSaveEnabled: false });
    });

    it('lets an in-progress manual save finish when automatic saving is switched off', async () => {
        let finishSave;
        saveStoreDraft.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
        const preference = renderHook(() => useStoreDraftPreferences(useAuthStore(state => state.user)));
        const draft = renderHook(() => useStoreForm({ form }), { wrapper });
        let pendingSave;
        await act(async () => {
            pendingSave = draft.result.current.saveDraftNow();
            await Promise.resolve();
        });
        act(() => preference.result.current.setAutoSaveEnabled(false));
        expect(draft.result.current.draftState).toMatchObject({ status: 'saving', autoSaveEnabled: false });
        await act(async () => {
            finishSave({ savedAt: 2 });
            await pendingSave;
        });
        await expectSaveNotice();
        expect(draft.result.current.draftState).toMatchObject({ status: 'saved', savedAt: 2, autoSaveEnabled: false });
    });

    it.each([
        ['account', { user: { id: 8, role: 'BUSINESS' } }],
        ['session', { sessionRevision: 91 }],
    ])('rejects old form writes after a %s transition', async (_name, nextState) => {
        useAuthStore.setState({ sessionRevision: 90 });
        const draft = renderHook(() => useStoreForm({ form }), { wrapper });
        act(() => draft.result.current.handleValuesChange());
        act(() => useAuthStore.setState(nextState));
        await act(async () => { vi.advanceTimersByTime(5000); });
        await act(async () => { await draft.result.current.saveDraftNow(); });
        draft.unmount();
        await act(async () => { await Promise.resolve(); });
        expect(saveStoreDraft).not.toHaveBeenCalled();
    });

    it('restores tab navigation before disk lookup even when automatic saving is disabled', async () => {
        localStorage.setItem('reserve:store-draft:auto-save:member:7', 'false');
        readRegistrationNavigation.mockReturnValue({
            values: { name: '돌아온 가게', _onboardingStep: 'identity' },
            mainImage: [], detailImages: [], changed: true,
            state: { status: 'pending', savedAt: 123, error: null },
        });
        const diskReads = readStoreDraft.mock.calls.length;
        const { result } = renderHook(() => useStoreForm({ form }), { wrapper });
        await act(async () => { await Promise.resolve(); });
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({
            name: '돌아온 가게', _onboardingStep: 'identity', mainImage: [], detailImages: [],
        }));
        expect(readStoreDraft.mock.calls).toHaveLength(diskReads);
        expect(result.current.draftState).toMatchObject({ status: 'saved', savedAt: 123, autoSaveEnabled: false });
    });

    it('입력 전 무료 공간의 고정값을 복원할 작성 내역으로 보관하지 않아요', async () => {
        useAuthStore.setState({ user: { id: 7, role: 'USER' } });
        const space = { ...form, getFieldsValue: () => ({ serviceDomain: 'POPUP', category: '공간', _onboardingStep: 'booking' }) };
        rememberRegistrationNavigation.mockClear();
        const { result, unmount } = renderHook(() => useStoreForm({ form: space }), { wrapper, reactStrictMode: true });
        await act(async () => { await Promise.resolve(); });
        expect(rememberRegistrationNavigation).not.toHaveBeenCalled();
        act(() => result.current.handleValuesChange({ bookingType: 'DAY' }));
        unmount();
        expect(rememberRegistrationNavigation).toHaveBeenCalledTimes(1);
    });

    it('opens the selected saved draft immediately from the draft list', async () => {
        const key = 'member:7:store:create:new';
        const draft = { key, savedAt: 123, values: { name: '보관한 가게' }, mainImage: [], detailImages: [] };
        readStoreDraft.mockResolvedValueOnce(draft);
        const initialEntries = [{ pathname: '/store/register', state: { storeDraftResume: { key, savedAt: 123 } } }];

        const { result } = renderHook(() => useStoreForm({ form }), {
            wrapper: ({ children }) => wrapper({ children, initialEntries }),
        });
        await act(async () => { await Promise.resolve(); });

        expect(confirmDraft).not.toHaveBeenCalled();
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({ name: '보관한 가게' }));
        expect(result.current.draftState).toMatchObject({ status: 'saved', savedAt: 123 });
    });

    it.each([
        ['opened normally', undefined],
        ['replaced after selecting it', 122],
    ])('asks before restoring a registration draft when %s', async (_reason, selectedAt) => {
        const key = 'member:7:store:create:new';
        readStoreDraft.mockResolvedValueOnce({ key, savedAt: 123, values: { name: '기존 초안' }, mainImage: [], detailImages: [] });
        const state = selectedAt ? { storeDraftResume: { key, savedAt: selectedAt } } : null;

        renderHook(() => useStoreForm({ form }), {
            wrapper: ({ children }) => wrapper({ children, initialEntries: [{ pathname: '/store/register', state }] }),
        });
        await act(async () => { await Promise.resolve(); });

        expect(form.setFieldsValue).not.toHaveBeenCalled();
        expect(confirmDraft).toHaveBeenCalledWith(expect.objectContaining({
            title: '임시저장된 내용이 있어요', okText: '이어서 작성', cancelText: '새로 작성',
        }));
    });

    it('clears both hidden fields when restoring a partial edit draft with a different postal code', async () => {
        const key = 'member:7:store:edit:12';
        readStoreDraft.mockResolvedValueOnce({
            key, savedAt: 123, baseFingerprint: 'base', values: { zipCode: '00002' }, mainImage: [], detailImages: [],
        });
        const initialData = { id: 12, name: '합성 가게', address: '합성 주소', zipCode: '00001', latitude: 0, longitude: 0 };
        const initialEntries = [{ pathname: '/store/12/edit', state: { storeDraftResume: { key, savedAt: 123 } } }];
        renderHook(() => useStoreForm({ form, mode: 'edit', storeId: 12, initialData }), {
            wrapper: ({ children }) => wrapper({ children, initialEntries }),
        });
        await act(async () => { await Promise.resolve(); });
        expect(form.setFieldsValue).toHaveBeenLastCalledWith(expect.objectContaining({
            zipCode: '00002', latitude: null, longitude: null,
        }));
    });

    it('asks before applying a selected edit draft against a changed store', async () => {
        const key = 'member:7:store:edit:12';
        readStoreDraft.mockResolvedValueOnce({
            key, savedAt: 123, values: { name: '이전 정보로 저장한 가게' }, mainImage: [], detailImages: [], baseFingerprint: 'old',
        });
        const initialData = { id: 12, name: '현재 가게' };
        const initialEntries = [{ pathname: '/store/12/edit', state: { storeDraftResume: { key, savedAt: 123 } } }];

        renderHook(() => useStoreForm({ form, mode: 'edit', storeId: 12, initialData }), {
            wrapper: ({ children }) => wrapper({ children, initialEntries }),
        });
        await act(async () => { await Promise.resolve(); });

        expect(form.setFieldsValue).toHaveBeenCalledTimes(1);
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({ name: '현재 가게' }));
        expect(confirmDraft).toHaveBeenCalledWith(expect.objectContaining({ title: '가게 정보가 달라졌어요' }));
    });

    it('applies only the current StrictMode navigation restore setup', async () => {
        readRegistrationNavigation.mockReturnValue({
            values: { name: 'StrictMode 복귀 가게', _onboardingStep: 'waiting' },
            mainImage: [], detailImages: [], changed: true,
            state: { status: 'idle', savedAt: null, error: null },
        });
        const strictWrapper = ({ children }) => <React.StrictMode>{wrapper({ children })}</React.StrictMode>;
        renderHook(() => useStoreForm({ form }), { wrapper: strictWrapper });
        await act(async () => { await Promise.resolve(); });
        const applies = form.setFieldsValue.mock.calls.filter(([values]) => values.name === 'StrictMode 복귀 가게');
        expect(applies).toHaveLength(1);
    });
});

describe('useStoreForm detail image order', () => {
    beforeEach(() => {
        localStorage.clear();
        useAuthStore.setState({ user: { id: 7, role: 'BUSINESS' }, isLoggedIn: true });
    });

    it.each([true, false, undefined])('keeps the list photo setting from the server when editing (%s)', squareListImage => {
        renderHook(() => useStoreForm({
            mode: 'edit', initialData: { id: 3, name: '가게', squareListImage }, storeId: 3, form,
        }), { wrapper });
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({ squareListImage }));
    });

    it('hydrates an explicitly disabled photo autoplay setting without replacing it with the default', () => {
        renderHook(() => useStoreForm({
            mode: 'edit', initialData: { id: 3, name: '가게', imageAutoplayEnabled: false }, storeId: 3, form,
        }), { wrapper });
        expect(form.setFieldsValue).toHaveBeenCalledWith(expect.objectContaining({ imageAutoplayEnabled: false }));
    });

    it.each([
        [{ address: '다른 합성 주소' }, null, null],
        [{ zipCode: '00002' }, null, null],
        [{ zipCode: '00002', latitude: '0', longitude: '0' }, null, null],
        [{ address: '다른 합성 주소', latitude: 1 }, null, null],
        [{ address: '다른 합성 주소', latitude: 1, longitude: 2 }, '1', '2'],
        [{ addressDetail: '합성 상세' }, '0', '0'],
    ])('never submits a previous location pair for a changed street or postal code (%#)', async (changes, lat, lng) => {
        const { buildStoreFormData } = await import('../../utils/form');
        const actual = await vi.importActual('../../utils/form');
        buildStoreFormData.mockImplementationOnce(actual.buildStoreFormData);
        const initialData = { id: 3, name: '합성 가게', address: '합성 주소', zipCode: '00001', latitude: 0, longitude: 0 };
        const editForm = { ...form, getFieldsValue: () => initialData };
        const { result } = renderHook(() => useStoreForm({ mode: 'edit', initialData, storeId: 3, form: editForm }), { wrapper });
        await act(async () => { await result.current.handleSubmit(changes); });
        const [, payload] = storeService.updateStore.mock.calls.at(-1);
        expect(payload.get('latitude')).toBe(lat);
        expect(payload.get('longitude')).toBe(lng);
        expect(payload.get('zipCode')).toBe(changes.zipCode ?? initialData.zipCode);
    });

    it('merges an identity edit with the original period, holidays and capacity while preserving explicit clears', async () => {
        const { buildStoreFormData } = await import('../../utils/form');
        const initialData = { id: 3, name: '가게', noShowDeposit: 0, bookingDeadlineHours: null,
            openDate: '2026-10-01', closeDate: '2026-12-31', closedDates: ['2026-11-01'], maxCapacityPerSlot: 4 };
        const { result } = renderHook(() => useStoreForm({ mode: 'edit', initialData, storeId: 3, form }), { wrapper });
        await act(async () => { await result.current.handleSubmit({ name: '소개 수정', closedDates: [] }); });
        const values = buildStoreFormData.mock.calls.at(-1)[0];
        expect(values.maxCapacityPerSlot).toBe(4);
        expect(values.operatingPeriod.map(date => date.format('YYYY-MM-DD'))).toEqual(['2026-10-01', '2026-12-31']);
        expect(values.closedDates).toEqual([]);
        expect(values.bookingDeadlineHours).toBe(0);
    });

    it('sends the on-screen order even when a new photo is dragged before existing ones', async () => {
        const initialData = { id: 3, name: '가게', detailImageUrls: ['https://cdn.example.test/a.png', 'https://cdn.example.test/b.png'] };
        const { result } = renderHook(
            () => useStoreForm({ mode: 'edit', initialData, storeId: 3, form }),
            { wrapper },
        );
        const [existingA, existingB] = result.current.detailImages;
        const newPhoto = { uid: 'new-1', name: 'new.png', originFileObj: new File(['x'], 'new.png', { type: 'image/png' }) };

        act(() => result.current.handleDetailImagesChange({ fileList: [newPhoto, existingB, existingA] }));
        await act(async () => { await result.current.handleSubmit({ name: '가게' }); });

        const sent = storeService.updateStore.mock.calls.at(-1)[1];
        expect(sent.getAll('existingDetailImageUrls')).toEqual(['https://cdn.example.test/b.png', 'https://cdn.example.test/a.png']);
        expect(sent.getAll('detailImages')).toHaveLength(1);
        expect(sent.getAll('detailImageOrder')).toEqual(['n0', 'e0', 'e1']);
    });
});
