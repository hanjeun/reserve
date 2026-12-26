import { useLayoutEffect, useRef } from 'react';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import useMessage from '../../hooks/useMessage';
import { memberTaskCurrent } from './assistantMemberActions';

// 대화가 닫히면 포털의 확인창과 처리 전 조회도 닫아요.
export default function useMemberConfirmation(scope) {
    const { confirm } = useMessage();
    const operation = useRef(null);
    const lifetime = useRef(null);
    useLayoutEffect(() => {
        const controller = new AbortController();
        lifetime.current = { epoch: currentSession().epoch, signal: controller.signal };
        return () => {
            controller.abort();
            const dialog = operation.current;
            dialog?.settle(false);
            dialog?.modal?.destroy?.();
        };
    }, [scope.task, scope.memberId, scope.revision]);

    const current = () => lifetime.current && !lifetime.current.signal.aborted
        && isCurrentSession(lifetime.current.epoch) && memberTaskCurrent(scope);
    const ask = options => {
        if (!current() || operation.current) return Promise.resolve(false);
        return new Promise(resolve => {
            const dialog = { settle: approved => {
                if (operation.current !== dialog) return;
                operation.current = null;
                resolve(approved && current());
            } };
            operation.current = dialog;
            dialog.modal = confirm({
                ...options, cancelText: '돌아가기', focusable: { autoFocusButton: 'cancel' },
                onOk: () => dialog.settle(true), onCancel: () => dialog.settle(false), afterClose: () => dialog.settle(false),
            });
        });
    };
    return { ask, current, signal: () => lifetime.current.signal };
}
