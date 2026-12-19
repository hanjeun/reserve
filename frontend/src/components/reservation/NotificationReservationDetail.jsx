import { useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { useListSearchParams } from '../../hooks/useListQueryNormalization';
import Bone from '../common/Bone';
import DataState from '../common/DataState';
import LoadingStatus from '../common/LoadingStatus';
import ReservationDetailModal from './ReservationDetailModal';
import chatService from '../../services/chatService';
import useAuthStore from '../../store/useAuthStore';
import { reservationNotificationId } from '../../utils/listQueryParams';

function NotificationReservationModal({ id, open, onClose }) {
    const memberId = useAuthStore(state => state.isLoggedIn ? state.user?.id : null);
    const revision = useAuthStore(state => state.sessionRevision);
    const detail = useQuery({
        queryKey: ['notification-reservation', id, memberId, revision],
        queryFn: ({ signal }) => chatService.getNotificationReservation(id, signal),
        enabled: open && memberId != null,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    let placeholder;
    if (detail.isPending || detail.isFetching) {
        placeholder = <LoadingStatus aria-label="예약 상세를 불러오는 중" aria-busy="true">
            <Bone height={120} borderRadius={12} />
        </LoadingStatus>;
    } else if (detail.isError) {
        placeholder = <DataState state="error" kind="reservation" requestType="detail" subject="예약 상세"
            error={detail.error} compact onRetry={detail.refetch} />;
    }
    return <ReservationDetailModal reservation={placeholder ? null : detail.data}
        open={open} onClose={onClose} placeholder={placeholder}
        showPaymentHistory={memberId != null && detail.data?.memberId === memberId} />;
}

NotificationReservationModal.propTypes = {
    id: PropTypes.number.isRequired,
    open: PropTypes.bool.isRequired,
    onClose: PropTypes.func.isRequired,
};

export default function NotificationReservationDetail() {
    const [params, setParams] = useListSearchParams();
    const id = reservationNotificationId(params);
    const [lastId, setLastId] = useState(id);
    if (id != null && id !== lastId) setLastId(id);
    const target = id ?? lastId;
    if (target == null) return null;

    const close = () => setParams(current => {
        const next = new URLSearchParams(current);
        next.delete('notification');
        return next;
    }, { replace: true });
    return <NotificationReservationModal id={target} open={id != null} onClose={close} />;
}
