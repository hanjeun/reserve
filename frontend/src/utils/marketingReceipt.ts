// 서버가 동의 이력에 기록한 한국 날짜만 표시해요. 재요청 시 브라우저 시각으로 덮어쓰지 않아요.
export default function marketingReceipt(agreed: boolean, recorded?: string | null): string {
    const date = recorded?.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    const result = agreed ? '이메일 마케팅 수신에 동의했어요.' : '이메일 마케팅 수신 동의를 철회했어요.';
    return date ? `RESERVE · ${date[1]}년 ${Number(date[2])}월 ${Number(date[3])}일 ${result}` : result;
}
