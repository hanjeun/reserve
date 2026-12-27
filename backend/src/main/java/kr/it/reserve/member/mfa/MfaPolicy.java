package kr.it.reserve.member.mfa;

import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class MfaPolicy {
    private final MfaProperties properties;

    public boolean requires(Member member) {
        return fixed(member) || member.isLoginMfaRequired();
    }
    public static boolean fixed(Member member) {
        return member.isAccountRecoveryMfaRequired() || member.isAdmin();
    }
    public boolean offersEnrollment(Member member) {
        return properties.isEnabled() && member.isBusiness() && !requires(member);
    }
    public static boolean strong(String method) {
        return "PASSWORD_MFA".equals(method) || "OAUTH_MFA".equals(method) || "QR_MFA".equals(method) || "PASSKEY".equals(method);
    }
}
