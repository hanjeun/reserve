export default function ReservationCompletionNotice({ text }: { text?: string }) {
    return <p className="reserve-reservation-completion" role="status">{text}</p>;
}
