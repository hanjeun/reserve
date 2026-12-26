/** 서버가 반환한 명시적 허가만 따른다. 항목 합계로 권한을 재구성하지 않는다. */
export const canCloseStore = (readiness?: { canClose?: boolean } | null) => readiness?.canClose === true;
export const canWithdrawMember = (readiness?: { canWithdraw?: boolean } | null) => readiness?.canWithdraw === true;
