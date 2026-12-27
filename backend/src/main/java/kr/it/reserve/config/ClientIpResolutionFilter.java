package kr.it.reserve.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.security.ip.IpLoginProtection;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/** 입장·인증·일반 요청 제한이 동일한 주소를 사용하도록 첫 제한 검사 전에 검증한다. */
final class ClientIpResolutionFilter extends OncePerRequestFilter {
    private final IpLoginProtection protection;

    ClientIpResolutionFilter(IpLoginProtection protection) {
        this.protection = protection;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (protection != null) IpExtractor.useVerifiedAddress(request, protection.clientAddress(request));
        chain.doFilter(request, response);
    }
}
