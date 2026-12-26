import { useCallback, useEffect, useRef, useState } from 'react';
import PaymentMethodDialog from '../components/payment/PaymentMethodDialog';
import type adService from '../services/adService';
import type paymentService from '../services/paymentService';
import type { Reservation } from '../services/reservationService';
import useAuthStore from '../store/useAuthStore';
import { configuredPaymentMethods, type PaymentMethod } from '../utils/paymentMethods';
import usePaymentTermsNotice from './usePaymentTermsNotice';

type PreparedPayment = Awaited<ReturnType<typeof paymentService.prepare>> | Awaited<ReturnType<typeof adService.preparePayment>>;
export type PaymentSummary = Partial<Pick<Reservation, 'storeName' | 'reservationCode' | 'reservationDate' | 'reservationTime' | 'guestCount' | 'attendanceRefundEnabled'>> & {
    kind?: 'RESERVATION' | 'ADVERTISEMENT'; adType?: string; startDate?: string; endDate?: string; dailyPrice?: number; exposureDays?: number;
};
type DialogState = {
    id: number; revision: number; open: boolean; prepared: PreparedPayment; summary: PaymentSummary;
    methods: PaymentMethod[]; selectedId: string;
};
type PendingSelection = {
    id: number; revision: number; closing?: boolean; method?: PaymentMethod | null;
    resolve: (method: PaymentMethod | null | undefined) => void;
};

export default function usePaymentMethodDialog() {
    const revision: number = useAuthStore(state => state.sessionRevision);
    const rememberTerms = usePaymentTermsNotice();
    const [dialog, setDialog] = useState<DialogState | null>(null);
    const pending = useRef<PendingSelection | null>(null);
    const sequence = useRef(0);
    useEffect(() => () => { pending.current?.resolve(null); pending.current = null; }, [revision]);
    const choosePayment = useCallback((prepared: PreparedPayment, summary: PaymentSummary = {}) => {
        const methods = configuredPaymentMethods(import.meta.env, prepared);
        if (!methods.length) throw new Error('사용 가능한 결제 수단을 불러오지 못했어요.');
        if (!prepared.storeId || !prepared.merchantUid || !Number.isSafeInteger(prepared.amount) || prepared.amount <= 0)
            throw new Error('결제 금액과 주문 정보를 확인하지 못했어요.');
        if (pending.current) throw new Error('이미 결제를 준비하고 있어요.');
        return new Promise<PaymentMethod | null | undefined>(resolve => {
            const current: number = useAuthStore.getState().sessionRevision;
            const id = ++sequence.current;
            pending.current = { resolve, revision: current, id };
            setDialog({ prepared, summary, methods, selectedId: methods[0].id, revision: current, id, open: true });
        });
    }, []);
    const settle = useCallback((method: PaymentMethod | null) => {
        const active = pending.current;
        if (!active || active.closing) return;
        active.closing = true;
        active.method = method;
        setDialog(current => current ? { ...current, open: false } : null);
    }, []);
    const closed = useCallback((id: number) => {
        const active = pending.current;
        if (active?.id === id) {
            pending.current = null;
            active.resolve(active.revision === useAuthStore.getState().sessionRevision ? active.method : null);
        }
        setDialog(current => current?.id === id && !current.open ? null : current);
    }, []);
    const paymentDialog = dialog && dialog.revision === revision ? <PaymentMethodDialog
        {...dialog} onChange={(selectedId: string) => setDialog(current => current?.methods.some(method => method.id === selectedId) ? { ...current, selectedId } : current)}
        onConfirm={(method: PaymentMethod) => settle(method)} onClose={() => settle(null)} afterClose={() => closed(dialog.id)}
        onViewTerms={() => rememberTerms(dialog.summary.kind!)}
    /> : null;
    return { choosePayment, paymentDialog };
}
