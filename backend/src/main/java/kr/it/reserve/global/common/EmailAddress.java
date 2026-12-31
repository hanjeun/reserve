package kr.it.reserve.global.common;

import java.util.Locale;

public final class EmailAddress {
    private EmailAddress() {}

    // 요청·조회·사용 제한에만 적용해요. 과거 동의 증빙은 저장된 주소 원문으로 확인해요.
    public static String normalize(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }
}
