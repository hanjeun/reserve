package kr.it.reserve.member.mfa;

import java.time.Instant;

public final class TestAuthenticator {
    private TestAuthenticator() {}

    public static String currentCode(String enrollmentSecret) {
        return MfaCrypto.code(enrollmentSecret, Instant.now().getEpochSecond() / 30, 6);
    }
}
