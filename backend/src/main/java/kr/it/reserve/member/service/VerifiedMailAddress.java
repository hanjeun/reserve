package kr.it.reserve.member.service;

import kr.it.reserve.config.oauth2.OAuth2UserInfo;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;

import java.util.Locale;
import java.util.Map;
import java.util.Objects;

public final class VerifiedMailAddress {
    private VerifiedMailAddress() {}

    // 로그인 수단 연결과 달리, 현재 발송 주소의 소유까지 확인한 제공자만 인정해요.
    public static void fromOAuth(Member member, OAuth2UserInfo info, String previousEmail, MarketingConsentRecorder recorder) {
        if (member.getMailAddressVersion() != null && !member.isLoginMethodsManaged()
                && providerInvalidatedAddress(member, info)) {
            member.invalidateMailAddressProof();
            if (recorder != null) recorder.addressChanged(member);
            return;
        }
        String verified = authoritative(member, info) ? info.getEmail() : null;
        update(member, previousEmail, verified, recorder);
    }

    static void update(Member member, String previousEmail, String verifiedEmail, MarketingConsentRecorder recorder) {
        boolean confirmed = member.confirmMailAddress(verifiedEmail);
        if (recorder != null && (confirmed || !Objects.equals(previousEmail, member.getEmail()))) {
            recorder.addressChanged(member);
        }
    }

    // 새 주소가 다른 회원과 충돌하면 로그인 주소를 바꾸지 못해도 이전 발송 증명은 무효예요.
    private static boolean providerInvalidatedAddress(Member member, OAuth2UserInfo info) {
        if (member.getProviderId() == null || !member.getProviderId().equals(info.getProviderId())) return false;
        if (info.getEmail() != null && !info.getEmail().equalsIgnoreCase(member.getEmail())) return true;
        Map<String, Object> attributes = info.getAttributes();
        if (attributes == null) return false;
        if (member.getProvider() == AuthProvider.GOOGLE) return Boolean.FALSE.equals(attributes.get("email_verified"));
        return member.getProvider() == AuthProvider.KAKAO
                && attributes.get("kakao_account") instanceof Map<?, ?> account
                && (Boolean.FALSE.equals(account.get("is_email_valid"))
                || Boolean.FALSE.equals(account.get("is_email_verified")));
    }

    private static boolean authoritative(Member member, OAuth2UserInfo info) {
        String email = info.getEmail();
        if (email == null || member.getProviderId() == null || !member.getProviderId().equals(info.getProviderId())) return false;
        Map<String, Object> attributes = info.getAttributes();
        if (attributes == null) return false;
        if (member.getProvider() == AuthProvider.GOOGLE) {
            if (!Boolean.TRUE.equals(attributes.get("email_verified")) || !email.equals(attributes.get("email"))) return false;
            String domain = email.substring(email.lastIndexOf('@') + 1).toLowerCase(Locale.ROOT);
            return domain.equals("gmail.com") || attributes.get("hd") instanceof String hosted
                    && domain.equals(hosted.toLowerCase(Locale.ROOT));
        }
        return member.getProvider() == AuthProvider.KAKAO
                && attributes.get("kakao_account") instanceof Map<?, ?> account
                && email.equals(account.get("email"))
                && Boolean.TRUE.equals(account.get("is_email_valid"))
                && Boolean.TRUE.equals(account.get("is_email_verified"));
    }
}
