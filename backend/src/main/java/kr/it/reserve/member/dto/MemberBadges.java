package kr.it.reserve.member.dto;

import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;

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
        if ((business || admin) && pro) {
            var preference = preferenceFor(member, now);
            return new MemberBadges(admin && preference != PublicBadgePreference.PRO,
                    business && preference != PublicBadgePreference.PRO,
                    preference == PublicBadgePreference.PRO || preference == PublicBadgePreference.BOTH);
        }
        return admin || business || pro ? new MemberBadges(admin, business, pro) : null;
    }

    public static PublicBadgePreference preferenceFor(Member member, Instant now) {
        var role = member.getRole();
        if ((role != Role.BUSINESS && role != Role.ADMIN) || !member.hasPro(now)) return null;
        var preference = member.getPublicBadgePreference();
        if (preference == PublicBadgePreference.PRO || preference == PublicBadgePreference.BOTH) return preference;
        if (role == Role.ADMIN) return preference == PublicBadgePreference.ADMINISTRATOR ? preference : PublicBadgePreference.BOTH;
        return PublicBadgePreference.VERIFIED_BUSINESS;
    }

    // 회원이 나중에 사업자로 전환해도 개인 공간에 사업자 배지를 붙이지 않는다.
    public static boolean hasVisibleStoreVerification(Member owner, boolean personalRegistration) {
        return !personalRegistration && hasVisibleBusinessVerification(owner);
    }

    public static boolean hasVisibleBusinessVerification(Member owner) {
        return canShow(owner) && owner.getRole() == Role.BUSINESS;
    }

    private static boolean canShow(Member member) {
        return member != null && member.isPublicBadgesVisible() && !member.isDeleted() && !member.isSuspended();
    }
}
