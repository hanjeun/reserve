package kr.it.reserve.config.qrlogin;

import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.jwt.repository.RefreshTokenRepository;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.member.dto.MemberResponse;
import kr.it.reserve.member.mfa.MfaService;
import kr.it.reserve.member.repository.MemberRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;

@Service
@RequiredArgsConstructor
public class QrLoginSessionIssuer {
    private final TokenProvider tokens;
    private final MfaService mfa;
    private final MemberRepository members;
    private final RefreshTokenRepository sessions;

    record Login(MemberResponse member, TokenProvider.IssuedSession session, MfaService.Ticket ticket, MfaService.View step) { }

    @Transactional
    public Login issue(QrLoginRequests.Request request) {
        var approval = request.approval();
        var member = members.findActiveByIdForUpdate(approval.memberId()).orElseThrow(QrLoginSessionIssuer::unavailable);
        var source = sessions.findBySessionIdForUpdate(approval.sessionId(), approval.memberId())
                .orElseThrow(QrLoginSessionIssuer::unavailable);
        var now = Instant.now();
        var expires = Instant.ofEpochMilli(request.validUntil());
        if (!now.isBefore(expires) || member.isSuspended() || !member.isTermsAgreed()
                || member.getAuthVersion() != approval.authVersion() || source.getAuthVersion() != approval.authVersion()
                || !tokens.isSessionLive(member, source, LocalDateTime.ofInstant(now, ZoneOffset.UTC))
                || !tokens.isLoginSessionCurrent(member, source.getOauthAuthenticatedAt(), source.getLoginMethod())) throw unavailable();

        var oauthAt = source.getOauthAuthenticatedAt();
        var ticket = mfa.beginQrLogin(member, oauthAt, request.rememberMe());
        if (ticket != null) return new Login(null, null, ticket, mfa.status(ticket.value(), null, null));
        return new Login(MemberResponse.fromEntity(member), tokens.issueQrSession(member, oauthAt, request.rememberMe()), null, null);
    }

    private static AuthException unavailable() {
        return new AuthException("휴대폰 승인을 확인할 수 없어요. 새 QR로 다시 시도해주세요.", HttpStatus.GONE);
    }
}
