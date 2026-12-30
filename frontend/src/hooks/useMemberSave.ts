import { create } from 'zustand';
import useAuthStore from '../store/useAuthStore';

type Member = NonNullable<ReturnType<typeof useAuthStore.getState>['user']>;
type Settings = Pick<Member, 'name' | 'emailNotificationEnabled' | 'marketingAgreed' | 'latitude' | 'longitude'
    | 'locationAddress' | 'locationZipCode' | 'locationAddressDetail'>;
type Operation = {
    submit: () => Promise<Member>;
    select: (saved: Member) => Partial<Settings> | null;
    success: (saved: Member) => void;
    failure: (error: unknown) => void;
    refresh?: boolean;
};

type SaveField = keyof Pick<Settings, 'name' | 'emailNotificationEnabled' | 'marketingAgreed'> | 'location';
// 화면을 다시 열어도 같은 세션의 같은 항목만 저장 완료까지 기다려요.
const usePending = create<Partial<Record<SaveField, number>>>(() => ({}));

export default function useMemberSave(user: Member | null, field: SaveField) {
    const revision = useAuthStore(state => state.sessionRevision);
    const loading = usePending(state => state[field] === revision);
    const current = () => {
        const auth = useAuthStore.getState();
        return user?.id != null && auth.sessionRevision === revision && !auth.isLoggingOut
            && auth.user?.id === user.id && auth.user.role === user.role ? auth : null;
    };

    const save = async ({ submit, select, success, failure, refresh }: Operation) => {
        if (!current() || usePending.getState()[field] === revision) return;
        usePending.setState({ [field]: revision });
        try {
            const saved = await submit();
            const auth = current();
            if (!auth?.user) return;
            const patch = saved?.id === auth.user.id && saved.role === auth.user.role ? select(saved) : null;
            if (!patch) throw new Error('저장한 설정을 확인할 수 없어요. 다시 확인해주세요.');
            auth.updateUser({ ...auth.user, ...patch });
            if (refresh) await auth.checkAuth(true);
            if (current()) success(saved);
        } catch (error) {
            if (current()) failure(error);
        } finally {
            if (usePending.getState()[field] === revision) usePending.setState({ [field]: undefined });
        }
    };

    return { save, loading };
}
