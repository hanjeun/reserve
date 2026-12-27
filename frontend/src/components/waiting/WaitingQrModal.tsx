import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import useAuthStore from '../../store/useAuthStore';
import waitingService from '../../services/waitingService';
import { DataState, ModalLoading } from '../common';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import ResponsiveModal from '../common/ResponsiveModal';
import QrSymbol from '../common/QrSymbol';
import { appUrl } from '../../config/siteUrls';
import { storeDetailPath } from '../../utils/storePublicAddress';
import { checkInQrUrl } from '../../utils/checkInQrLink';

type Props = { open: boolean; onClose: () => void; entryId?: number | null; storeId?: number | null };

export default function WaitingQrModal({ open, onClose, entryId, storeId }: Props) {
    const revision = useAuthStore(state => state.sessionRevision);
    const loggedIn = useAuthStore(state => state.isLoggedIn);
    const onsite = storeId != null;
    const [expiredToken, setExpiredToken] = useState<string | null>(null);
    const qr = useQuery({ queryKey: ['waitingQr', revision, onsite ? 'onsite' : 'entry', storeId ?? entryId],
        queryFn: async ({ signal }) => {
            let token;
            if (onsite) token = await waitingService.getOnsiteQr(storeId, signal);
            else if (entryId != null) token = await waitingService.getEntryQr(entryId, signal);
            else throw new Error('QR을 다시 불러와주세요.');
            if (onsite && !storeDetailPath({ publicId: token?.storePublicId })) throw new Error('가게 주소를 확인하지 못했어요.');
            if (!token?.token || !(new Date(token.expiresAt).getTime() > Date.now())) throw new Error('QR 유효 시간이 지났어요. 새 QR을 불러와주세요.');
            return token;
        },
        enabled: Boolean(open && loggedIn && (storeId ?? entryId)), staleTime: 0, gcTime: 0, retry: false,
        refetchInterval: open ? (onsite ? 10 * 60_000 : 4 * 60_000) : false, refetchIntervalInBackground: false });
    useEffect(() => {
        const token = qr.data;
        if (!token?.token) return undefined;
        const timer = setTimeout(() => setExpiredToken(token.token), Math.max(0, new Date(token.expiresAt).getTime() - Date.now()));
        return () => clearTimeout(timer);
    }, [qr.data]);
    const valid = qr.data?.token && qr.data.token !== expiredToken;
    const value = valid && qr.data ? onsite
        ? appUrl(`${storeDetailPath({ publicId: qr.data.storePublicId })}#waiting-token=${encodeURIComponent(qr.data.token)}`)
        : checkInQrUrl(qr.data.token) : null;
    return <ResponsiveModal title={onsite ? '현장 웨이팅 접수 QR' : '웨이팅 입장 QR'} open={open} onCancel={onClose}
        rootClassName="reserve-qr-modal" footer={null} width={340} mobileSize="content" centered>
        <div className="reserve-waiting-qr">
            {qr.isFetching ? <ModalLoading text="QR 코드를 불러오는 중..." minHeight="260px" />
                : value && !qr.error ? <QrSymbol value={value} size={260} title={onsite ? '현장 웨이팅 접수 QR' : '웨이팅 입장 QR'} />
                    : <DataState state="error" subject="웨이팅 QR" error={qr.error} compact
                        title="QR을 다시 불러와주세요." onRetry={qr.refetch} retrying={qr.isFetching} />}
            <p>{onsite ? '도착한 손님이 휴대폰으로 스캔해 접수할 수 있어요.' : '호출 후 직원에게 이 QR을 보여주세요.'}</p>
            <UnderlinedTextButton loading={qr.isFetching} onClick={() => qr.refetch()}>새 QR 보기</UnderlinedTextButton>
        </div>
    </ResponsiveModal>;
}
