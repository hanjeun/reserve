package kr.it.reserve.config;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.nimbusds.jwt.JWTClaimsSet;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.http.Cookie;
import kr.it.reserve.config.jwt.*;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.member.entity.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;
import org.springframework.security.core.context.SecurityContextHolder;
import java.time.LocalDateTime;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class JwtAuthenticationFilterLifecycleTest {
    @AfterEach void clear() { SecurityContextHolder.clearContext(); }
    @Test void expiredCookieRemainsAnonymousAndOnlyUnexpectedFailuresAreErrors() throws Exception {
        TokenProvider tokens = mock(TokenProvider.class);
        var expired = new SignedTokens.Expired(new JWTClaimsSet.Builder().build());
        when(tokens.verifyAuthentication("synthetic-cookie")).thenThrow(expired)
                .thenThrow(new IllegalStateException("synthetic-cookie"));
        var request = new MockHttpServletRequest();
        request.setCookies(new Cookie("access_token", "synthetic-cookie"));
        var response = new MockHttpServletResponse();
        FilterChain chain = mock(FilterChain.class);
        var filter = new JwtAuthenticationFilter(tokens);
        var logger = (Logger) LoggerFactory.getLogger(JwtAuthenticationFilter.class);
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            filter.doFilter(request, response, chain);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThat(appender.list).noneMatch(event -> event.getLevel().isGreaterOrEqual(Level.WARN));
            filter.doFilter(request, response, chain);
            verify(chain, times(2)).doFilter(request, response);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThat(appender.list).filteredOn(event -> event.getLevel() == Level.ERROR)
                    .extracting(ILoggingEvent::getFormattedMessage)
                    .containsExactly("JWT filter internal error: errorType=IllegalStateException");
            assertThat(appender.list).noneMatch(event -> event.getFormattedMessage().contains("synthetic-cookie"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }
    @Test void authenticationUsesOneVerifiedResultAndTheCurrentDatabaseRole() throws Exception {
        TokenProvider tokens = mock(TokenProvider.class);
        var member = Member.builder().id(1L).role(Role.ADMIN).build();
        LocalDateTime original = LocalDateTime.of(2026, 10, 16, 8, 0);
        when(tokens.verifyAuthentication("access-value")).thenReturn(
                new TokenProvider.VerifiedAuthentication(member, original, "OAUTH", "device-id"));
        var request = new MockHttpServletRequest();
        request.addHeader("Authorization", "Bearer access-value");
        FilterChain chain = mock(FilterChain.class);
        new JwtAuthenticationFilter(tokens).doFilter(request, new MockHttpServletResponse(), chain);
        assertThat(SecurityUtil.getCurrentMember()).isSameAs(member);
        assertThat(SecurityUtil.getOAuthAuthenticationAt()).isEqualTo(original);
        assertThat(SecurityUtil.getLoginMethod()).isEqualTo("OAUTH");
        assertThat(SecurityUtil.getSessionId()).isEqualTo("device-id");
        assertThat(SecurityContextHolder.getContext().getAuthentication().getAuthorities())
                .extracting(Object::toString).containsExactly("ROLE_ADMIN");
        assertThat(SecurityContextHolder.getContext().getAuthentication().getDetails().toString()).doesNotContain("access-value");
        verify(tokens).verifyAuthentication("access-value");
        verifyNoMoreInteractions(tokens);
        verify(chain).doFilter(org.mockito.ArgumentMatchers.eq(request), org.mockito.ArgumentMatchers.any());
    }
    @Test void passwordSessionDoesNotAcquireTheMembersLatestProviderProof() throws Exception {
        TokenProvider tokens = mock(TokenProvider.class);
        var member = Member.builder().id(1L).role(Role.USER).oauthAuthenticatedAt(LocalDateTime.now()).build();
        when(tokens.verifyAuthentication("password-value")).thenReturn(
                new TokenProvider.VerifiedAuthentication(member, null, "PASSWORD", "password-device"));
        var request = new MockHttpServletRequest();
        request.setCookies(new Cookie("access_token", "password-value"));
        new JwtAuthenticationFilter(tokens).doFilter(request, new MockHttpServletResponse(), mock(FilterChain.class));
        assertThat(SecurityUtil.getOAuthAuthenticationAt()).isNull();
        assertThat(SecurityUtil.getLoginMethod()).isEqualTo("PASSWORD");
    }
    @Test void failedVerificationDoesNotInstallAuthenticationAndStillContinuesTheChain() throws Exception {
        TokenProvider tokens = mock(TokenProvider.class);
        when(tokens.verifyAuthentication("invalid-value")).thenThrow(new JwtException("invalid verified context"));
        var request = new MockHttpServletRequest();
        request.addHeader("Authorization", "Bearer invalid-value");
        FilterChain chain = mock(FilterChain.class);
        var response = new MockHttpServletResponse();
        new JwtAuthenticationFilter(tokens).doFilter(request, response, chain);
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        verify(chain).doFilter(request, response);
    }
    @Test void distinctSameNameCookieCredentialsAreNotChosenByHeaderOrder() throws Exception {
        TokenProvider tokens = mock(TokenProvider.class);
        var request = new MockHttpServletRequest();
        request.setCookies(new Cookie("access_token", "first"), new Cookie("access_token", "second"));
        new JwtAuthenticationFilter(tokens).doFilter(request, new MockHttpServletResponse(), mock(FilterChain.class));
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        verifyNoInteractions(tokens);
    }
}
