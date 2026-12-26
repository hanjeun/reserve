import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import api from '../../api/axios';
import { isCurrentSession, currentSession } from '../../api/sessionScope';
import { API_ENDPOINTS } from '../../constants/api';
import { adminKeys } from '../../hooks/queryKeys';
import { readBulkReceipt } from '../../services/bulkMail';
import { finishMail, subscribeMailProgress, trackedMail } from '../../services/bulkMailProgress';

type Notice = Record<'success' | 'warning', (text: string) => void>;
// 주소와 본문은 보관하지 않아요. 재접속 시에도 발송 요청이 아닌 상태 조회만 실행해요.
export default function useBulkMailStatus(ownerId: number | string | null, message: Notice) {
    const client = useQueryClient();
    const owner = ownerId == null ? '' : String(ownerId);
    const batches = useSyncExternalStore(subscribeMailProgress, () => trackedMail(owner));
    useEffect(() => {
        if (!batches.length) return;
        const { epoch } = currentSession();
        const controller = new AbortController();
        const active = () => !controller.signal.aborted && isCurrentSession(epoch);
        let timer: ReturnType<typeof setTimeout>;
        let delay = 2000;
        const refresh = async () => {
            if (!active()) return;
            for (const { batchId: id } of batches) {
                if (!active() || document.hidden) break;
                try {
                    const row = readBulkReceipt(await api.get<unknown>(API_ENDPOINTS.MAIL.BULK_STATUS(id), { signal: controller.signal }));
                    if (!active() || row.batchId !== id || row.pending) continue;
                    if (row.sent) void client.invalidateQueries({ queryKey: adminKeys.sentMails() });
                    if (row.blocked || row.review) message.warning(`발송 제외 ${row.blocked}건 · 확인 필요 ${row.review}건`);
                    else message.success(row.localOnly ? `모의 발송 ${row.simulated}건을 마쳤어요.` : `${row.sent}건을 보냈어요.`);
                    finishMail(owner, id);
                    return;
                } catch (error) {
                    const failure = error as { status?: number; response?: { status?: number } };
                    const status = failure?.status ?? failure?.response?.status;
                    if (!active() || status === 401 || status === 403) return;
                    if (status === 404) {
                        message.warning('발송 상태를 확인하지 못했어요.');
                        finishMail(owner, id);
                        return;
                    }
                }
            }
            delay = Math.min(delay * 2, 60000);
            if (active()) timer = setTimeout(refresh, delay);
        };
        timer = setTimeout(refresh, delay);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [batches, client, message, owner]);
}
