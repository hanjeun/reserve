import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, PageContainer } from '../../components/common';
import TextLink from '../../components/common/TextLink';
import { PageDescription, PageTitle } from '../../components/common/PageTypography';
import QrScanResult from '../../components/reservation/QrScanResult';
import { confirmedScan, isObsoleteScan, type CheckInResponse, type ScanResult } from '../../components/reservation/qrScanPresentation';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { invalidateReservationData } from '../../hooks/invalidateAfterWrite';
import reservationService from '../../services/reservationService';
import waitingService from '../../services/waitingService';
import { checkInTokenFromHash } from '../../utils/checkInQrLink';

function CheckInConfirmation({ token }: { token: string }) {
    const client = useQueryClient();
    const request = useRef<AbortController | null>(null);
    const [result, setResult] = useState<ScanResult | null>(null);
    const waiting = token.startsWith('rw1.e.');
    const kind = waiting ? 'waiting' : 'reservation';
    const completed = result?.state === 'success' || result?.state === 'duplicate';
    const checking = result?.state === 'checking';
    useEffect(() => () => request.current?.abort(), []);

    const confirm = async () => {
        if (request.current || completed) return;
        const controller = new AbortController();
        request.current = controller;
        setResult({ kind, state: 'checking' });
        try {
            const response: CheckInResponse = waiting
                ? { kind: 'waiting', response: await waitingService.checkInByQr(token, controller.signal) }
                : { kind: 'reservation', response: await reservationService.checkInByQr(token, controller.signal) };
            if (controller.signal.aborted) return;
            setResult(confirmedScan(response));
            if (waiting) void client.invalidateQueries({ queryKey: ['waiting'] });
            else void invalidateReservationData(client);
        } catch (error) {
            if (!controller.signal.aborted && !isObsoleteScan(error)) {
                setResult({ kind, state: 'error', error });
            }
        } finally {
            request.current = null;
        }
    };

    return <>
        <QrScanResult result={result} />
        {!completed && <Button variant="primary" loading={checking} onClick={confirm}>
            {waiting ? '웨이팅 입장 확인' : '예약 체크인 확인'}
        </Button>}
    </>;
}

export default function CheckInQr() {
    useDocumentTitle('방문 체크인');
    const token = checkInTokenFromHash(useLocation().hash);
    const valid = token && !token.startsWith('rw1.j.');
    return <PageContainer size="sm">
        <PageTitle>방문 체크인</PageTitle>
        <PageDescription>{valid ? '현장에서 안내받은 QR의 방문을 확인해주세요.' : '방문 QR을 다시 스캔해주세요.'}</PageDescription>
        {valid && <CheckInConfirmation key={token} token={token} />}
        <TextLink to="/business?tab=qr-checkin">QR 스캐너 열기</TextLink>
    </PageContainer>;
}
