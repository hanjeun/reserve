package kr.it.reserve.global.ratelimit;

import jakarta.servlet.http.HttpServletRequest;
import java.util.function.Function;

/** 프록시 검증을 거치지 않은 요청은 직접 연결한 피어만 사용한다. */
public final class IpExtractor {

    /** 파싱 실패 시 쓰는 값. 이상 요청이 한 버킷을 공유하게 되므로 오히려 조이는 쪽이다. */
    private static final String UNKNOWN = "unknown";
    private static final String VERIFIED = IpExtractor.class.getName() + ".verified";
    private record VerifiedAddress(String value) {
        @Override public String toString() { return "VerifiedAddress[redacted]"; }
    }

    /** 헤더 값 폭주 방어 — IPv6 최대 표기(45자)보다 넉넉하되 무한하지는 않게. */
    private static final int MAX_IP_LENGTH = 64;

    private IpExtractor() {}

    public static String extract(HttpServletRequest request) {
        String address = verifiedOrElse(request, incoming -> sanitize(incoming.getRemoteAddr()));
        return address != null ? address : UNKNOWN;
    }

    /** 검증에 실패한 프록시 요청은 null을 유지해 헤더나 프록시 자체 주소로 재시도하지 않는다. */
    public static String verifiedOrElse(HttpServletRequest request, Function<HttpServletRequest, String> fallback) {
        if (request.getAttribute(VERIFIED) instanceof VerifiedAddress address) return address.value();
        return fallback.apply(request);
    }

    public static void useVerifiedAddress(HttpServletRequest request, String address) {
        request.setAttribute(VERIFIED, new VerifiedAddress(address));
    }

    /**
     * 제한 키에는 IP 리터럴만 허용한다. 요청 중 DNS 조회를 하지 않도록 문자 형식으로 검사한다.
     * @return 유효하면 공백을 제거한 IP, 아니면 null
     */
    private static String sanitize(String raw) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if (value.isEmpty() || value.length() > MAX_IP_LENGTH) {
            return null;
        }
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            boolean allowed = (c >= '0' && c <= '9')
                    || (c >= 'a' && c <= 'f')
                    || (c >= 'A' && c <= 'F')
                    || c == '.' || c == ':' || c == '%';
            if (!allowed) {
                return null;
            }
        }
        return value;
    }
}
