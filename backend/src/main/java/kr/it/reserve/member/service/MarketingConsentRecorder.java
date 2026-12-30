package kr.it.reserve.member.service;

import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.Member;

/** 정기 안내를 켠 경우에만 동의·철회와 같은 트랜잭션에서 발송 계획을 갱신해요. */
@FunctionalInterface
public interface MarketingConsentRecorder {
    void record(MarketingConsentHistory history);

    default void addressChanged(Member member) {}
}
