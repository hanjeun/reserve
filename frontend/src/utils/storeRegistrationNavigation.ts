import useAuthStore from '../store/useAuthStore';

type DraftImage = { uid: string; name: string } & (
    { kind: 'existing'; existingUrl: string; url: string }
    | { kind: 'local'; type: string; lastModified: number; file: File }
);
type RegistrationDraft = {
    values: Record<string, unknown>;
    mainImage: DraftImage[]; detailImages: DraftImage[]; changed: boolean;
    state: { status: string; savedAt: number | null; error: string | null };
};
type Session = { user?: { id: number; role: string } | null; sessionRevision: number };

export const REGISTRATION_BACK_EVENT = 'reserve:registration-step-back';
const snapshots = new Map<string, RegistrationDraft>();

export const requestRegistrationStepBack = () => {
    const event = new CustomEvent(REGISTRATION_BACK_EVENT, { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
};

// 탭 메모리의 이동 복구와 사용자 디스크 자동 저장 설정을 분리한다.
export const readRegistrationNavigation = (key: string) => snapshots.get(key);
export const rememberRegistrationNavigation = (key: string, snapshot: RegistrationDraft) => {
    snapshots.delete(key);
    snapshots.set(key, snapshot);
    if (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value!);
};
export const clearRegistrationNavigation = () => snapshots.clear();

const unsubscribe = useAuthStore.subscribe((current: Session, previous: Session) => {
    if (current.user?.id !== previous.user?.id || current.user?.role !== previous.user?.role
        || current.sessionRevision !== previous.sessionRevision) snapshots.clear();
});
const hot = import.meta.hot;
hot?.dispose(() => { unsubscribe(); snapshots.clear(); });
