package kr.it.reserve.lifecycle.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

/** 회원 탈퇴 전에 해결해야 하는 소유 자원과 금전 미결 상태. */
public record MemberWithdrawalReadiness(
        long openStores,
        int unresolvedReservations,
        long unresolvedRefunds,
        long openPaymentIssues,
        long unfinishedWebhooks,
        boolean recoveryEnabled) {

    public MemberWithdrawalReadiness(long openStores, int unresolvedReservations, long unresolvedRefunds,
            long openPaymentIssues, long unfinishedWebhooks) {
        this(openStores, unresolvedReservations, unresolvedRefunds, openPaymentIssues, unfinishedWebhooks, false);
    }

    public MemberWithdrawalReadiness withRecoveryEnabled(boolean enabled) {
        return new MemberWithdrawalReadiness(openStores, unresolvedReservations, unresolvedRefunds,
                openPaymentIssues, unfinishedWebhooks, enabled);
    }

    /** 파생 접근자도 JSON에 포함되도록 {@link JsonProperty}를 명시한다. */
    @JsonProperty("canWithdraw")
    public boolean canWithdraw() {
        return openStores == 0
                && unresolvedReservations == 0
                && unresolvedRefunds == 0
                && openPaymentIssues == 0
                && unfinishedWebhooks == 0;
    }
}
