import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { assertCurrentSession, currentSession, isCurrentSession, sessionFailure } from '../../api/sessionScope';

type Action = 'suspend' | 'ban';
type Target = { id: number; name?: string; email?: string; storeName?: string };
type Selection = { action: Action; target: Target; session: number; open: boolean };
type Fields = { days: number; reason: string };
type Decision = Fields & { id: number; session: number; action: Action };
type Operation = {
    submit: (values: Decision) => Promise<unknown>;
    onSuccess: (values: Fields) => void;
    onError: () => void;
};

/** 같은 대상도 취소 후 다시 열면 별개의 확인 요청이에요. */
export default function useSanctionDialog(actions: { suspend: Operation; ban?: Operation }) {
    const session = currentSession().epoch;
    const [selection, setSelection] = useState<Selection | null>(null);
    const active = useRef<Selection | null>(null);
    const submitting = useRef(false);
    useLayoutEffect(() => () => { active.current = null; }, []);
    const mutation = useMutation({
        mutationFn: (values: Decision) => {
            assertCurrentSession(values.session);
            return actions[values.action]!.submit(values);
        },
        onSuccess: (_, values) => {
            if (isCurrentSession(values.session)) actions[values.action]!.onSuccess(values);
        },
        onError: (error, values) => {
            const { isStaleSession, isSessionExpired } = sessionFailure(error);
            if (isCurrentSession(values.session) && !isStaleSession && !isSessionExpired) actions[values.action]!.onError();
        },
    });

    const show = (action: Action, target: Target) => {
        if (active.current || !actions[action] || !isCurrentSession(session)) return;
        const next = { action, target, session, open: true };
        active.current = next;
        setSelection(next);
    };
    const close = () => {
        if (!selection || selection !== active.current || submitting.current || !isCurrentSession(selection.session)) return;
        active.current = null;
        setSelection({ ...selection, open: false });
    };
    const submit = async (action: Action, values: Fields) => {
        if (!selection || selection !== active.current || selection.action !== action || !isCurrentSession(selection.session) || submitting.current) return;
        submitting.current = true;
        try { await mutation.mutateAsync({ ...values, id: selection.target.id, session: selection.session, action }); }
        catch { return; } // 실패 안내는 각 요청에서 처리하고 입력 내용을 유지해요.
        finally { submitting.current = false; }
        close();
    };
    const dialog = (action: Action) => ({
        open: selection?.open === true && selection.action === action,
        loading: mutation.isPending && mutation.variables?.action === action,
        target: selection?.target,
        onCancel: () => { if (selection?.action === action) close(); },
        onOk: (values: Fields) => submit(action, values),
    });
    return { show, dialog, busy: mutation.isPending };
}
