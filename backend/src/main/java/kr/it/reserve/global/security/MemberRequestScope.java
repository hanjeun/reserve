package kr.it.reserve.global.security;

import jakarta.servlet.http.HttpServletRequest;
import kr.it.reserve.global.error.MemberException;

public final class MemberRequestScope {
    private MemberRequestScope() {}

    // 헤더는 화면을 연 계정과의 일치 여부만 확인하고, 쓰기 대상은 인증 정보로 정한다.
    public static void require(HttpServletRequest request, Long authenticatedId) {
        var ids = request.getHeaders("X-Reserve-Member-Id");
        if (authenticatedId == null || ids == null || !ids.hasMoreElements()
                || !authenticatedId.toString().equals(ids.nextElement()) || ids.hasMoreElements()) {
            throw MemberException.conflict("로그인 상태가 변경됐어요. 새로고침 후 다시 시도해주세요.");
        }
    }
}
