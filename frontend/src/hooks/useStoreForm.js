import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { storeService } from '../services';
import useMessage from './useMessage';
import useAuthStore from '../store/useAuthStore';
import StateIllustration from '../components/common/StateIllustration';
import useStoreDraftPreferences, { getStoreDraftAutoSaveEnabled, showStoreDraftAutoSaveNotice } from './useStoreDraftPreferences';
import { buildStoreFormData } from '../utils/form';
import { hasDistanceCoordinates } from '../utils/distanceSort';
import { migrateOnboardingDraft, normalizeOnboardingSubmission } from '../utils/storeOnboarding';
import { handleApiError } from '../utils/errorHandler';
import { getDetailImageUrl } from '../utils/image';
import {
    deleteStoreDraft,
    fingerprintStoreDraftBase,
    hydrateDraftImages,
    hydrateStoreFormValues,
    makeStoreDraftKey,
    purgeExpiredStoreDrafts,
    readStoreDraft,
    saveStoreDraft,
    serializeDraftImages,
    serializeStoreFormValues,
} from '../utils/storeDraftStorage';
import { clearRegistrationNavigation, readRegistrationNavigation, rememberRegistrationNavigation } from '../utils/storeRegistrationNavigation';
import { takeStoreTransfer } from '../utils/assistantStoreTransfer';
import { invalidateStoreData } from './invalidateAfterWrite';

const AUTO_SAVE_IDLE_MS = 1000;
const AUTO_SAVE_MAX_WAIT_MS = 5000;
// 탭 안에서 같은 작성 화면으로 복귀할 때만 이전 저장을 이어받는다.
const pendingNavigationSaves = new WeakMap();
const parseTime = value => (value ? dayjs(`2000-01-01T${value}:00`) : null);

const initialValuesFromStore = initialData => {
    if (!initialData) return {};
    return {
        name: initialData.name,
        category: initialData.category,
        serviceDomain: initialData.serviceDomain,
        address: initialData.address,
        zipCode: initialData.zipCode ?? '',
        addressDetail: initialData.addressDetail ?? '',
        latitude: initialData.latitude ?? undefined,
        longitude: initialData.longitude ?? undefined,
        phone: initialData.phone,
        description: initialData.description,
        noShowDeposit: initialData.noShowDeposit,
        reservationEnabled: initialData.reservationEnabled !== false,
        maxCapacityPerSlot: initialData.maxCapacityPerSlot ?? undefined,
        autoApprovalEnabled: initialData.autoApprovalEnabled ?? false,
        autoCompletionEnabled: initialData.autoCompletionEnabled ?? false,
        serviceDurationMinutes: initialData.serviceDurationMinutes === 0 ? 60 : initialData.serviceDurationMinutes ?? 60,
        allowLatePayment: initialData.allowLatePayment ?? false,
        allowDuplicateReservation: initialData.allowDuplicateReservation ?? false,
        emailNotificationEnabled: initialData.emailNotificationEnabled ?? true,
        imageAutoplayEnabled: initialData.imageAutoplayEnabled ?? true,
        squareListImage: initialData.squareListImage,
        waitingIntakeMode: initialData.waitingIntakeMode ?? 'OFF',
        fullRefundDays: initialData.fullRefundDays ?? 3,
        partialRefundDays: initialData.partialRefundDays ?? 1,
        partialRefundRate: initialData.partialRefundRate ?? 50,
        bookingDeadlineHours: initialData.bookingDeadlineHours ?? 0,
        bookingOpeningMode: initialData.bookingOpening ? 'SCHEDULED' : 'IMMEDIATE',
        bookingOpeningDate: initialData.bookingOpening ? dayjs(initialData.bookingOpening.opensAt).startOf('day') : null,
        bookingOpeningTime: initialData.bookingOpening ? dayjs(initialData.bookingOpening.opensAt) : null,
        bookingOpeningPeriod: initialData.bookingOpening
            ? [dayjs(initialData.bookingOpening.from), dayjs(initialData.bookingOpening.to)] : null,
        paymentTimeoutMinutes: initialData.paymentTimeoutMinutes ?? 30,
        reservationSlotMinutes: initialData.reservationSlotMinutes ?? 30,
        nearbyRadiusKm: initialData.nearbyRadiusKm ?? 3,
        closedDays: initialData.closedDays ?? [],
        closedDates: (initialData.closedDates ?? []).map(date => dayjs(date)),
        maxAdvanceBookingDays: initialData.maxAdvanceBookingDays ?? undefined,
        bookingType: initialData.bookingType ?? 'SLOT',
        sessionTimes: (initialData.sessionTimes ?? []).map(parseTime),
        operatingPeriod: (initialData.openDate || initialData.closeDate)
            ? [initialData.openDate ? dayjs(initialData.openDate) : null,
                initialData.closeDate ? dayjs(initialData.closeDate) : null]
            : null,
        times: initialData.openTime && initialData.closeTime
            ? [parseTime(initialData.openTime), parseTime(initialData.closeTime)]
            : null,
        breakTimes: initialData.breakStartTime && initialData.breakEndTime
            ? [parseTime(initialData.breakStartTime), parseTime(initialData.breakEndTime)]
            : null,
    };
};

// 일부 필드만 담긴 초안이나 수정값에 이전 주소의 숨은 좌표가 섞이지 않게 한다.
const clearStaleCoordinates = (values, base, submitted = values) => {
    const moved = Object.hasOwn(base, 'address') && ['address', 'zipCode'].some(key => Object.hasOwn(values, key)
        && String(values[key] ?? '').trim() !== String(base[key] ?? '').trim());
    if (!moved) return values;
    const { latitude, longitude } = Object.hasOwn(submitted, 'latitude') || Object.hasOwn(submitted, 'longitude')
        ? submitted : values;
    if (hasDistanceCoordinates(latitude, longitude)
        && (Number(latitude) !== Number(base.latitude) || Number(longitude) !== Number(base.longitude))) return values;
    return { ...values, latitude: null, longitude: null };
};

const existingImagesFromStore = initialData => {
    const mainImage = initialData?.mainImageUrl ? [{
        uid: '-1',
        name: 'main-image',
        status: 'done',
        url: getDetailImageUrl(initialData.mainImageUrl),
        existingUrl: initialData.mainImageUrl,
    }] : [];

    const detailImages = (initialData?.detailImageUrls ?? []).map((url, index) => ({
        uid: `-detail-${index}`,
        name: `detail-image-${index}`,
        status: 'done',
        url: getDetailImageUrl(url),
        existingUrl: url,
    }));

    return { mainImage, detailImages };
};

const draftFailureMessage = error => {
    if (error?.name === 'QuotaExceededError') {
        return '브라우저 저장 공간이 부족해 임시저장하지 못했어요. 새 이미지 수나 크기를 줄여주세요.';
    }
    return error?.message || '임시저장하지 못했어요.';
};

/** StoreRegister, StoreEdit에서 공유하는 폼·이미지·로컬 임시저장 로직 */
export const useStoreForm = ({
    mode = 'create',
    initialData = null,
    storeId = null,
    form,
    formReady = true,
    onRegistrationConflict,
}) => {
    const navigate = useNavigate();
    const location = useLocation();
    const resumeDraft = location.state?.storeDraftResume;
    const queryClient = useQueryClient();
    const { message, confirm } = useMessage();
    const user = useAuthStore(state => state.user);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const userId = user?.id;
    const personalDraft = user?.role === 'USER';
    const { autoSaveEnabled, setAutoSaveEnabled } = useStoreDraftPreferences(user);
    const toggleAutoSave = () => {
        const enabled = !getStoreDraftAutoSaveEnabled(user);
        if (setAutoSaveEnabled(enabled)) showStoreDraftAutoSaveNotice(message, enabled, personalDraft);
    };
    const [loading, setLoading] = useState(false);
    const [mainImage, setMainImage] = useState([]);
    const [detailImages, setDetailImages] = useState([]);
    const [draftState, setDraftState] = useState({ status: 'idle', savedAt: null, error: null });

    const draftKey = makeStoreDraftKey({ userId, mode, storeId, personal: personalDraft, recoveryDraftKey: resumeDraft?.key });
    const navigationKey = `${draftKey}:${sessionRevision}:${location.key}`;
    const navigationCompletedRef = useRef(false);
    const draftStateRef = useRef(draftState);
    const mainImageRef = useRef([]);
    const detailImagesRef = useRef([]);
    const baseFingerprintRef = useRef(null);
    const editBaseValuesRef = useRef({});
    const autoSaveTimerRef = useRef(null);
    const autoSaveMaxTimerRef = useRef(null);
    const autoSaveActiveRef = useRef(false);
    const pendingSaveRef = useRef(null);
    const saveQueueRef = useRef(Promise.resolve());
    const saveSequenceRef = useRef(0);
    const restoredKeyRef = useRef(/** @type {string | null} */ (null));
    const initializedEditKeyRef = useRef(/** @type {string | null} */ (null));
    const restoredObjectUrlsRef = useRef(new Set());
    const hasChangesRef = useRef(false);
    const mountedRef = useRef(true);
    const draftSessionRef = useRef({ userId, role: user?.role, sessionRevision });
    const confirmRef = useRef(confirm);
    useEffect(() => { confirmRef.current = confirm; }, [confirm]);
    useEffect(() => { draftStateRef.current = draftState; }, [draftState]);

    const isCurrentDraftSession = useCallback(() => {
        const auth = useAuthStore.getState();
        const started = draftSessionRef.current;
        return started.userId != null
            && auth.user?.id === started.userId
            && auth.user?.role === started.role
            && auth.sessionRevision === started.sessionRevision;
    }, []);

    const cancelAutoSave = useCallback(() => {
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        if (autoSaveMaxTimerRef.current) clearTimeout(autoSaveMaxTimerRef.current);
        autoSaveTimerRef.current = null;
        autoSaveMaxTimerRef.current = null;
    }, []);

    const revokeRestoredUrls = useCallback(nextFiles => {
        const retained = new Set((nextFiles ?? []).map(file => file?.draftObjectUrl).filter(Boolean));
        restoredObjectUrlsRef.current.forEach(url => {
            if (!retained.has(url)) URL.revokeObjectURL(url);
        });
        restoredObjectUrlsRef.current = retained;
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            cancelAutoSave();
            restoredObjectUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
            restoredObjectUrlsRef.current.clear();
        };
    }, [cancelAutoSave]);

    // 수정 모드는 서버 기준값을 먼저 넣는다. 그 다음 effect가 로컬 초안을 비교·복원한다.
    useEffect(() => {
        if (mode !== 'edit' || !initialData || !formReady || !form) return;
        const editKey = String(storeId ?? initialData.id ?? '');
        // React Query는 창 포커스 복귀 때 같은 가게를 새 객체로 다시 줄 수 있다. 그때 서버
        // 기준값을 재주입하면 사용자가 방금 입력한 수정 내용과 로컬 초안이 조용히 사라진다.
        // 한 편집 대상에는 최초 한 번만 기준값을 넣고, 다른 가게로 이동했을 때만 초기화한다.
        if (initializedEditKeyRef.current === editKey) return;
        initializedEditKeyRef.current = editKey;
        const values = initialValuesFromStore(initialData);
        editBaseValuesRef.current = values;
        const images = existingImagesFromStore(initialData);
        form.setFieldsValue(values);
        setMainImage(images.mainImage);
        setDetailImages(images.detailImages);
        mainImageRef.current = images.mainImage;
        detailImagesRef.current = images.detailImages;
        baseFingerprintRef.current = fingerprintStoreDraftBase({ values, ...images });
    }, [form, formReady, initialData, mode, storeId]);

    useEffect(() => {
        if (mode !== 'create' || !form || !formReady || baseFingerprintRef.current) return;
        baseFingerprintRef.current = fingerprintStoreDraftBase({
            values: form.getFieldsValue(true),
            mainImage: [],
            detailImages: [],
        });
    }, [form, formReady, mode]);

    const trackSave = useCallback((queued, automatic, announce = false) => {
        const sequence = ++saveSequenceRef.current;
        autoSaveActiveRef.current = automatic;
        saveQueueRef.current = queued;
        const pending = { sequence, queued, automatic };
        pendingSaveRef.current = pending;
        if (mountedRef.current) setDraftState(current => ({ ...current, status: 'saving', error: null }));

        return queued.then(record => {
            if (!isCurrentDraftSession()) return undefined;
            if (mountedRef.current && saveSequenceRef.current === sequence) {
                if (record) {
                    setDraftState({ status: 'saved', savedAt: record.savedAt, error: null });
                    hasChangesRef.current = false;
                } else {
                    setDraftState(current => ({ ...current, status: 'idle' }));
                }
            }
            if (announce && record) message.success('임시저장했어요.');
            return record;
        }).catch(error => {
            const errorMessage = draftFailureMessage(error);
            if (mountedRef.current && isCurrentDraftSession() && saveSequenceRef.current === sequence) {
                setDraftState(current => ({ ...current, status: 'error', error: errorMessage }));
            }
            if (announce && isCurrentDraftSession()) message.error(errorMessage);
            throw error;
        }).finally(() => {
            if (pendingSaveRef.current === pending) pendingSaveRef.current = null;
        });
    }, [isCurrentDraftSession, message]);

    const applyDraft = useCallback((draft, navigation = false) => {
        const restoredMain = hydrateDraftImages(draft.mainImage);
        const restoredDetail = hydrateDraftImages(draft.detailImages);
        const restoredValues = migrateOnboardingDraft(hydrateStoreFormValues(draft.values), mode);
        const nextFiles = [...restoredMain.files, ...restoredDetail.files];

        revokeRestoredUrls(nextFiles);
        restoredObjectUrlsRef.current = new Set([
            ...restoredMain.objectUrls,
            ...restoredDetail.objectUrls,
        ]);
        mainImageRef.current = restoredMain.files;
        detailImagesRef.current = restoredDetail.files;
        setMainImage(restoredMain.files);
        setDetailImages(restoredDetail.files);
        form.setFieldsValue({
            ...clearStaleCoordinates(restoredValues, editBaseValuesRef.current),
            mainImage: restoredMain.files,
            detailImages: restoredDetail.files,
        });
        setDraftState(navigation
            ? { ...draft.state, status: draft.state?.savedAt ? 'saved' : 'idle', error: null }
            : { status: 'saved', savedAt: draft.savedAt, error: null });
        hasChangesRef.current = navigation ? draft.changed : false;
        const pending = navigation && pendingNavigationSaves.get(draft);
        if (pending) void trackSave(pending.queued, pending.automatic).catch(() => undefined);
        if (!navigation) message.info('임시저장한 내용을 불러왔어요.');
    }, [form, message, mode, revokeRestoredUrls, trackSave]);

    const [assistantEntry, setAssistantEntry] = useState();
    useEffect(() => {
        const ready = form && formReady && draftKey && isCurrentDraftSession() && (mode === 'create' || initialData);
        if (!ready) return;
        const token = location.state?.assistantStoreEntry;
        if (restoredKeyRef.current === draftKey) {
            // 채팅에서 이미 열린 작성 화면을 다시 선택해도 입력 중인 값은 유지해요.
            if (token && assistantEntry?.token !== token
                && takeStoreTransfer(token, useAuthStore.getState(), mode, initialData) !== undefined) {
                message.info('기존 작성 내용이 있어 채팅의 제안을 입력하지 않았어요.');
            }
            return;
        }
        restoredKeyRef.current = draftKey;
        const navigationDraft = mode === 'create' && readRegistrationNavigation(navigationKey);
        let cancelled = false;
        let settled = false;

        const restore = async () => {
            try {
                if (navigationDraft) {
                    // 메모리 복구도 같은 취소 경계를 사용하며 IndexedDB를 열지 않는다.
                    const draft = await Promise.resolve(navigationDraft);
                    if (cancelled || !isCurrentDraftSession()) return;
                    applyDraft(draft, true);
                    settled = true;
                    return;
                }
                await purgeExpiredStoreDrafts();
                const draft = await readStoreDraft(draftKey);
                if (cancelled || !isCurrentDraftSession()) return;
                if (token) setAssistantEntry({ token, navigationKey, existing: Boolean(draft || resumeDraft) });
                const resumeRequested = resumeDraft?.key === draftKey;
                if (!draft) {
                    if (resumeRequested) message.info('임시저장한 내용을 찾을 수 없어요.');
                    settled = true;
                    return;
                }
                const baseChanged = mode === 'edit'
                    && draft.baseFingerprint
                    && baseFingerprintRef.current
                    && draft.baseFingerprint !== baseFingerprintRef.current;
                const baseMatches = mode === 'create' || draft.baseFingerprint === baseFingerprintRef.current;
                if (resumeRequested && resumeDraft.savedAt === draft.savedAt && baseMatches) {
                    applyDraft(draft);
                    settled = true;
                    return;
                }
                const savedLabel = new Intl.DateTimeFormat('ko-KR', {
                    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
                }).format(draft.savedAt);

                confirmRef.current({
                    title: baseChanged ? '가게 정보가 달라졌어요' : '임시저장된 내용이 있어요',
                    content: baseChanged
                        ? createElement('div', { style: { display: 'grid', gap: 8 } },
                            createElement(StateIllustration, { name: 'draft-conflict', size: 'sm', interactive: false }),
                            createElement('div', null,
                                createElement('div', null, `${savedLabel}에 저장한 초안과 현재 가게 정보가 달라요.`),
                                createElement('div', null, '초안을 불러오면 최신 값 일부가 바뀔 수 있어요.')))
                        : `${savedLabel}에 임시저장한 내용을 이어서 작성할까요?`,
                    okText: '이어서 작성',
                    cancelText: mode === 'create' ? '새로 작성' : '최신 정보 유지',
                    onOk: () => {
                        if (mountedRef.current && isCurrentDraftSession()) applyDraft(draft);
                    },
                    onCancel: async () => {
                        if (!mountedRef.current || !isCurrentDraftSession()) return;
                        await deleteStoreDraft(draftKey).catch(() => undefined);
                        if (mountedRef.current && isCurrentDraftSession()) {
                            setDraftState({ status: 'idle', savedAt: null, error: null });
                        }
                    },
                });
                settled = true;
            } catch (error) {
                if (!cancelled) {
                    setDraftState({ status: 'error', savedAt: null, error: draftFailureMessage(error) });
                    settled = true;
                }
            }
        };

        void restore();
        return () => {
            cancelled = true;
            // StrictMode의 effect 재실행 중 첫 비동기 조회가 취소됐으면 두 번째 setup이 다시 읽게 한다.
            if (!settled && restoredKeyRef.current === draftKey) restoredKeyRef.current = null;
        };
    }, [applyDraft, assistantEntry?.token, draftKey, form, formReady, initialData, isCurrentDraftSession, location.state?.assistantStoreEntry, message, mode, navigationKey, resumeDraft]);

    const persistDraft = useCallback(({ announce = false, automatic = false } = {}) => {
        if (automatic && (!isCurrentDraftSession() || !getStoreDraftAutoSaveEnabled(useAuthStore.getState().user))) {
            return Promise.resolve(undefined);
        }
        if (!draftKey || !form || !isCurrentDraftSession()) {
            const error = new Error('로그인 정보를 확인할 수 없어 임시저장하지 못했어요.');
            if (announce) message.error(error.message);
            return Promise.reject(error);
        }

        cancelAutoSave();

        // pagehide에 이어 바로 언마운트돼도 같은 변경을 다시 쓰지 않는다.
        const pending = pendingSaveRef.current;
        if (automatic && pending?.sequence === saveSequenceRef.current) return pending.queued;
        const snapshot = {
            key: draftKey,
            values: form.getFieldsValue(true),
            mainImage: mainImageRef.current,
            detailImages: detailImagesRef.current,
            baseFingerprint: baseFingerprintRef.current,
        };
        const queued = saveQueueRef.current
            .catch(() => undefined)
            .then(() => {
                if (!isCurrentDraftSession() || (automatic && !getStoreDraftAutoSaveEnabled(useAuthStore.getState().user))) {
                    return undefined;
                }
                return saveStoreDraft(snapshot);
            });
        return trackSave(queued, automatic, announce);
    }, [cancelAutoSave, draftKey, form, isCurrentDraftSession, message, trackSave]);

    const scheduleDraftSave = useCallback(() => {
        if (!isCurrentDraftSession()) return;
        hasChangesRef.current = true;
        // 진행 중인 이전 저장이 완료돼도 최신 변경을 saved로 오인하지 않게 무효화한다.
        saveSequenceRef.current += 1;
        if (!getStoreDraftAutoSaveEnabled(useAuthStore.getState().user)) {
            cancelAutoSave();
            setDraftState(current => current.status === 'idle' && current.error == null
                ? current : { ...current, status: 'idle', error: null });
            return;
        }
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        setDraftState(current => current.status === 'pending' && current.error == null
            ? current : { ...current, status: 'pending', error: null });
        autoSaveTimerRef.current = setTimeout(() => {
            autoSaveTimerRef.current = null;
            void persistDraft({ automatic: true }).catch(() => undefined);
        }, AUTO_SAVE_IDLE_MS);
        if (!autoSaveMaxTimerRef.current) {
            autoSaveMaxTimerRef.current = setTimeout(() => {
                autoSaveMaxTimerRef.current = null;
                void persistDraft({ automatic: true }).catch(() => undefined);
            }, AUTO_SAVE_MAX_WAIT_MS);
        }
    }, [cancelAutoSave, isCurrentDraftSession, persistDraft]);

    const handleValuesChange = useCallback(() => scheduleDraftSave(), [scheduleDraftSave]);

    // 저장된 초안과 조회 도중 직접 바꾼 값은 채팅에서 확인한 제안보다 우선해요.
    useEffect(() => {
        if (assistantEntry?.navigationKey !== navigationKey || !isCurrentDraftSession()) return;
        const values = takeStoreTransfer(assistantEntry.token, useAuthStore.getState(), mode, initialData);
        if (values === undefined) return;
        if (!values || assistantEntry.existing || hasChangesRef.current) {
            message.info(assistantEntry.existing || hasChangesRef.current ? '기존 작성 내용이 있어 채팅의 제안을 입력하지 않았어요.'
                : '가게 정보나 요청이 바뀌어 채팅의 제안을 입력하지 않았어요.');
            return;
        }
        form.setFieldsValue(values);
        scheduleDraftSave();
        message.info('채팅에서 확인한 내용을 입력했어요. 저장 전에 다시 확인해 주세요.');
    }, [assistantEntry, navigationKey, isCurrentDraftSession, mode, initialData, message, form, scheduleDraftSave]);

    const handleMainImageChange = useCallback(({ fileList }) => {
        const next = fileList.slice(-1);
        revokeRestoredUrls([...next, ...detailImagesRef.current]);
        mainImageRef.current = next;
        setMainImage(next);
        scheduleDraftSave();
    }, [revokeRestoredUrls, scheduleDraftSave]);

    const handleDetailImagesChange = useCallback(({ fileList }) => {
        const next = fileList.slice(0, 5);
        revokeRestoredUrls([...mainImageRef.current, ...next]);
        detailImagesRef.current = next;
        setDetailImages(next);
        scheduleDraftSave();
    }, [revokeRestoredUrls, scheduleDraftSave]);

    const saveDraftNow = useCallback(
        () => persistDraft({ announce: true }).catch(() => undefined),
        [persistDraft],
    );

    useEffect(() => {
        if (!autoSaveEnabled || !isCurrentDraftSession()) {
            cancelAutoSave();
            if (autoSaveActiveRef.current || !isCurrentDraftSession()) saveSequenceRef.current += 1;
            setDraftState(current => current.status === 'pending' || (current.status === 'saving' && autoSaveActiveRef.current)
                ? { ...current, status: 'idle', error: null }
                : current);
        } else if (hasChangesRef.current) {
            scheduleDraftSave();
        }
    }, [autoSaveEnabled, cancelAutoSave, isCurrentDraftSession, scheduleDraftSave, sessionRevision, userId, user?.role]);

    useEffect(() => () => {
        if (hasChangesRef.current) void persistDraft({ automatic: true }).catch(() => undefined);
        if (mode !== 'create' || !form || !draftKey || navigationCompletedRef.current || !isCurrentDraftSession()) return;
        const values = form.getFieldsValue(true);
        // 무료 공간의 업종과 예약 방식은 초기값이다. 빈 첫 단계가 사용자가 선택한 저장 초안을 가리지 않게 한다.
        if (personalDraft && !hasChangesRef.current && !draftStateRef.current.savedAt
            && values._onboardingStep === 'booking' && !values.name && !mainImageRef.current.length && !detailImagesRef.current.length) return;
        const hasProgress = values.serviceDomain || values.category || values.name
            || (values._onboardingStep && values._onboardingStep !== 'industry')
            || mainImageRef.current.length || detailImagesRef.current.length;
        if (!hasProgress) return;
        const snapshot = {
            values: serializeStoreFormValues(values),
            mainImage: serializeDraftImages(mainImageRef.current),
            detailImages: serializeDraftImages(detailImagesRef.current),
            state: draftStateRef.current,
            changed: hasChangesRef.current,
        };
        rememberRegistrationNavigation(navigationKey, snapshot);
        const pending = pendingSaveRef.current;
        if (!snapshot.changed || pending?.sequence !== saveSequenceRef.current) return;
        pendingNavigationSaves.set(snapshot, pending);
        void pending.queued.then(record => {
            if (!record || !isCurrentDraftSession()) return;
            snapshot.changed = false;
            snapshot.state = { status: 'saved', savedAt: record.savedAt, error: null };
        }, () => undefined).finally(() => pendingNavigationSaves.delete(snapshot));
    }, [draftKey, form, isCurrentDraftSession, mode, navigationKey, personalDraft, persistDraft]);

    useEffect(() => {
        const warnBeforeUnload = event => {
            if (!hasChangesRef.current || !isCurrentDraftSession()) return;
            event.preventDefault();
            event.returnValue = '';
        };
        const flushBeforeHide = () => {
            if (hasChangesRef.current) void persistDraft({ automatic: true }).catch(() => undefined);
        };
        window.addEventListener('beforeunload', warnBeforeUnload);
        window.addEventListener('pagehide', flushBeforeHide);
        return () => {
            window.removeEventListener('beforeunload', warnBeforeUnload);
            window.removeEventListener('pagehide', flushBeforeHide);
        };
    }, [isCurrentDraftSession, persistDraft]);

    const appendImages = formData => {
        if (mode === 'create') {
            if (mainImageRef.current[0]?.originFileObj) {
                formData.append('mainImage', mainImageRef.current[0].originFileObj);
            }
            detailImagesRef.current.forEach(file => {
                if (file.originFileObj) formData.append('detailImages', file.originFileObj);
            });
            return;
        }

        if (mainImageRef.current[0]?.existingUrl) {
            formData.append('existingMainImageUrl', mainImageRef.current[0].existingUrl);
        } else if (mainImageRef.current[0]?.originFileObj) {
            formData.append('mainImage', mainImageRef.current[0].originFileObj);
        }

        // 화면 순서를 그대로 저장하려고 칸마다 "e{i}"(기존 i번째) / "n{j}"(새 파일 j번째)를 함께 보낸다.
        // 기존·새 목록만 보내면 서버는 기존 → 새 순서로 붙여서, 새 사진을 앞으로 끌어온 정렬이 사라진다.
        const existingUrls = [];
        const order = [];
        let newCount = 0;
        detailImagesRef.current.forEach(file => {
            if (file.existingUrl) {
                order.push(`e${existingUrls.length}`);
                existingUrls.push(file.existingUrl);
            } else if (file.originFileObj) {
                order.push(`n${newCount}`);
                newCount += 1;
                formData.append('detailImages', file.originFileObj);
            }
        });
        existingUrls.forEach(url => formData.append('existingDetailImageUrls', url));
        order.forEach(token => formData.append('detailImageOrder', token));
    };

    const handleSubmit = async values => {
        setLoading(true);
        cancelAutoSave();
        try {
            const personal = mode === 'create' ? user?.role === 'USER' : initialData?.personalRegistration === true;
            const base = mode === 'edit' ? editBaseValuesRef.current : {};
            const changes = clearStaleCoordinates({ ...form.getFieldsValue(true), ...values }, base, values);
            const submitted = normalizeOnboardingSubmission({ ...base, ...changes }, mode, personal);
            const formData = buildStoreFormData(submitted);
            appendImages(formData);

            if (mode === 'create') await storeService.createStore(formData);
            else await storeService.updateStore(storeId, formData);

            if (mode === 'create') {
                navigationCompletedRef.current = true;
                clearRegistrationNavigation();
            }

            // 서버 저장 뒤 캐시 갱신 오류를 저장 실패로 처리해 중복 제출하지 않게 한다.

            // 가게 변경은 이름·대표 사진을 참조하는 즐겨찾기·광고 캐시도 무효화한다.
            await Promise.all([
                invalidateStoreData(queryClient),
                queryClient.invalidateQueries({ queryKey: ['waiting-stores'] }),
                queryClient.invalidateQueries({ queryKey: ['unified-search', 'public'] }),
            ]).catch(() => undefined);
            hasChangesRef.current = false;
            // 제출 직전에 이미 시작된 IndexedDB write가 delete보다 늦게 끝나 초안을 되살리는
            // 경합을 막는다. 타이머는 위에서 취소했으므로 현재 큐까지만 비운 뒤 삭제하면 된다.
            saveSequenceRef.current += 1;
            await saveQueueRef.current.catch(() => undefined);
            await deleteStoreDraft(draftKey).catch(() => undefined);
            const subject = personal ? '공간' : '가게';
            message.success(mode === 'create' ? (personal ? '공간이 등록됐어요' : '가게가 등록됐어요') : `${subject} 정보가 수정됐어요`);
            navigate('/my-stores');
        } catch (error) {
            void persistDraft({ automatic: true }).catch(() => undefined);
            const planLimit = mode === 'create' && error.response?.status === 409 && await onRegistrationConflict?.();
            if (!planLimit) handleApiError(error, message, mode === 'create' ? '가게 등록에 실패했어요' : '가게 수정에 실패했어요');
        } finally {
            setLoading(false);
        }
    };

    return {
        loading,
        mainImage,
        detailImages,
        draftState: { ...draftState, autoSaveEnabled, toggleAutoSave, personalDraft },
        handleSubmit,
        handleValuesChange,
        handleMainImageChange,
        handleDetailImagesChange,
        saveDraftNow,
        getInitialValues: () => initialValuesFromStore(initialData),
    };
};
