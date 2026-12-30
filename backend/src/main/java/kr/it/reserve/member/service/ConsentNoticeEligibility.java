package kr.it.reserve.member.service;

/** 해당 회원의 원동의 시점과 현재 모두 연령·법정대리인 요건을 확인한 경우에만 허용해요. */
@FunctionalInterface
public interface ConsentNoticeEligibility {
    boolean allowed(long memberId, long consentHistoryId);
}
