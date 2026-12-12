package kr.it.reserve.member.dto;

import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.store.entity.Store;

import java.time.Instant;

public record MemberBadges(boolean administrator, boolean verifiedBusiness, boolean pro) {
    public static MemberBadges visibleFor(Member member) {
        return visibleFor(member, Instant.now());
    }

    public static MemberBadges visibleFor(Member member, Instant now) {
        if (!canShow(member)) return null;
        // 사업자 승인·자격 회수가 갱신하는 회원 역할을 사용한다.
        boolean admin = member.getRole() == Role.ADMIN;
        boolean business = member.getRole() == Role.BUSINESS;
        boolean pro = member.hasPro(now);
        if (business && pro) {
            boolean showPro = preferenceFor(member, now) == PublicBadgePreference.PRO;
            return new MemberBadges(false, !showPro, showPro);
        }
        return admin || business || pro ? new MemberBadges(admin, business, pro) : null;
    }

    public static PublicBadgePreference preferenceFor(Member member, Instant now) {
        if (member.getRole() != Role.BUSINESS || !member.hasPro(now)) return null;
        return member.getPublicBadgePreference() == null ? PublicBadgePreference.VERIFIED_BUSINESS
                : member.getPublicBadgePreference();
    }

    // 회원이 나중에 사업자로 전환해도 개인 공간에 사업자 배지를 붙이지 않는다.
    public static boolean hasVisibleStoreVerification(Store store) {
        return store != null && !store.isPersonalRegistration() && hasVisibleBusinessVerification(store.getOwner());
    }

    public static boolean hasVisibleBusinessVerification(Member owner) {
        return canShow(owner) && owner.getRole() == Role.BUSINESS;
    }

    private static boolean canShow(Member member) {
        return member != null && member.isPublicBadgesVisible() && !member.isDeleted() && !member.isSuspended();
    }
}
