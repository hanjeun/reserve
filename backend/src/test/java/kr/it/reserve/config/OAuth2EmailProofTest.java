package kr.it.reserve.config;

import kr.it.reserve.config.oauth2.CustomOAuth2UserService;
import kr.it.reserve.config.oauth2.GoogleOAuth2UserInfo;
import kr.it.reserve.config.oauth2.KakaoOAuth2UserInfo;
import kr.it.reserve.config.oauth2.NaverOAuth2UserInfo;
import kr.it.reserve.config.oauth2.OAuth2UserInfo;
import kr.it.reserve.config.oauth2.subject.OAuthSubjectSecurity;
import kr.it.reserve.config.oauth2.subject.OAuthSubjectSecurityService;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MarketingConsentRecorder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class OAuth2EmailProofTest {
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 29, 11, 0);
    private static final String ORIGINAL = "member@workspace.test";
    private final MemberRepository members = mock(MemberRepository.class);
    private final OAuthSubjectSecurityService subjects = mock(OAuthSubjectSecurityService.class);
    private final MarketingConsentRecorder recorder = mock(MarketingConsentRecorder.class);
    private final CustomOAuth2UserService oauth = new CustomOAuth2UserService(members, subjects);

    @BeforeEach
    void prepare() {
        var subject = mock(OAuthSubjectSecurity.class);
        when(subjects.lock(any(), anyString())).thenReturn(subject);
        when(subject.acceptsAuthentication(NOW)).thenReturn(true);
        when(members.save(any(Member.class))).thenAnswer(call -> call.getArgument(0));
        ReflectionTestUtils.setField(oauth, "consentRecorder", recorder);
    }

    private Member login(AuthProvider provider, OAuth2UserInfo info) {
        return ReflectionTestUtils.invokeMethod(oauth, "processOAuth2User", provider, info, "synthetic", NOW,
                NOW.plusHours(1).toInstant(ZoneOffset.UTC));
    }

    private static OAuth2UserInfo google(String email, boolean verified, String domain) {
        return new GoogleOAuth2UserInfo(Map.of("sub", "subject", "email", email, "email_verified", verified, "hd", domain));
    }

    private Member existing(boolean managed) {
        var member = Member.builder().id(13L).name("회원").provider(AuthProvider.GOOGLE).providerId("subject")
                .email(ORIGINAL).securityContactEmail("security@example.test").loginMethodsManaged(managed)
                .marketingAgreed(true).build();
        when(members.findActiveIdsByProviderAndProviderIdForUpdate("GOOGLE", "subject")).thenReturn(List.of(13L));
        when(members.findActiveByIdForUpdate(13L)).thenReturn(Optional.of(member));
        return member;
    }

    @ParameterizedTest
    @CsvSource({
            "gmail.com, true, '', true",
            "gmail.com, false, '', false",
            "workspace.test, true, WORKSPACE.TEST, true",
            "workspace.test, true, other.test, false",
            "workspace.test, true, '', false",
            "workspace.test, false, workspace.test, false",
            "gmail.com.example.test, true, '', false"
    })
    void newGoogleAccountNeedsBothVerificationAndAnAuthoritativeDomain(
            String domain, boolean verified, String hosted, boolean expected) {
        Member member = login(AuthProvider.GOOGLE, google("fixture@" + domain, verified, hosted));
        assertThat(member.getMailAddressVersion() != null).isEqualTo(expected);
        assertThat(member.getSecurityContactEmail()).isNull();
        verifyNoInteractions(recorder);
    }

    @ParameterizedTest
    @CsvSource({"true,true,true", "true,false,false", "false,true,false", "false,false,false"})
    void newKakaoAccountNeedsBothFlags(boolean valid, boolean verified, boolean expected) {
        var info = new KakaoOAuth2UserInfo(Map.of("id", "subject", "kakao_account",
                Map.of("email", ORIGINAL, "is_email_valid", valid, "is_email_verified", verified)));
        assertThat(login(AuthProvider.KAKAO, info).getMailAddressVersion() != null).isEqualTo(expected);
        verifyNoInteractions(recorder);
    }

    @Test
    void neitherANaverAddressNorAGeneratedPlaceholderProvesOwnership() {
        var naver = new NaverOAuth2UserInfo(Map.of("response", Map.of("id", "subject", "email", ORIGINAL)));
        assertThat(login(AuthProvider.NAVER, naver).getMailAddressVersion()).isNull();
        var missing = new GoogleOAuth2UserInfo(Map.of("sub", "subject", "email_verified", true));
        Member generated = login(AuthProvider.GOOGLE, missing);
        assertThat(generated.getEmail()).endsWith(".local");
        assertThat(generated.getMailAddressVersion()).isNull();
        verifyNoInteractions(recorder);
    }

    @Test
    void existingMemberNotifiesOncePerProofAndInvalidatesTheOldAddressBeforeReverification() {
        Member member = existing(false);
        var original = google(ORIGINAL, true, "workspace.test");
        login(AuthProvider.GOOGLE, original);
        String first = member.getMailAddressVersion();
        assertThat(first).hasSize(36);
        login(AuthProvider.GOOGLE, original);
        assertThat(member.getMailAddressVersion()).isEqualTo(first);
        verify(recorder).addressChanged(member);

        String next = "new@workspace.test";
        login(AuthProvider.GOOGLE, google(next, false, "workspace.test"));
        assertThat(member.getEmail()).isEqualTo(next);
        assertThat(member.getMailAddressVersion()).isNull();
        verify(recorder, times(2)).addressChanged(member);
        login(AuthProvider.GOOGLE, google(next, true, "workspace.test"));
        assertThat(member.getMailAddressVersion()).hasSize(36).isNotEqualTo(first);
        assertThat(member.getSecurityContactEmail()).isEqualTo("security@example.test");
        assertThat(member.isMarketingAgreed()).isTrue();
        verify(recorder, times(3)).addressChanged(member);
        verifyNoMoreInteractions(recorder);
    }

    @Test
    void conflictingAddressStopsOldDeliveriesUntilTheSameOwnerProvesTheAddressAgain() {
        Member member = existing(false);
        assertThat(member.confirmMailAddress(ORIGINAL)).isTrue();
        String first = member.getMailAddressVersion();
        String next = "conflict@workspace.test";
        when(members.findByEmailAndDeletedAtIsNull(next)).thenReturn(Optional.of(Member.builder().id(14L).build()));
        login(AuthProvider.GOOGLE, google(next, true, "workspace.test"));
        login(AuthProvider.GOOGLE, google(next, true, "workspace.test"));
        assertThat(member.getEmail()).isEqualTo(ORIGINAL);
        assertThat(member.getMailAddressVersion()).isNull();
        assertThat(member.isMarketingAgreed()).isTrue();
        verify(recorder).addressChanged(member);
        login(AuthProvider.GOOGLE, google(ORIGINAL, true, "workspace.test"));
        assertThat(member.getMailAddressVersion()).hasSize(36).isNotEqualTo(first);
        verify(recorder, times(2)).addressChanged(member);
    }

    @Test
    void absentEmailDoesNotInvalidateProofButExplicitLossOfVerificationDoes() {
        Member member = existing(false);
        assertThat(member.confirmMailAddress(ORIGINAL)).isTrue();
        String proof = member.getMailAddressVersion();
        login(AuthProvider.GOOGLE, new GoogleOAuth2UserInfo(Map.of("sub", "subject")));
        assertThat(member.getMailAddressVersion()).isEqualTo(proof);
        verifyNoInteractions(recorder);
        login(AuthProvider.GOOGLE, google(ORIGINAL, false, "workspace.test"));
        assertThat(member.getMailAddressVersion()).isNull();
        verify(recorder).addressChanged(member);
    }

    @ParameterizedTest
    @CsvSource({"true,false", "false,true"})
    void kakaoCannotKeepAnInvalidatedProof(boolean valid, boolean verified) {
        var member = existing(false);
        member.setProvider(AuthProvider.KAKAO);
        when(members.findActiveIdsByProviderAndProviderIdForUpdate("KAKAO", "subject")).thenReturn(List.of(13L));
        assertThat(member.confirmMailAddress(ORIGINAL)).isTrue();
        login(AuthProvider.KAKAO, new KakaoOAuth2UserInfo(Map.of("id", "subject", "kakao_account",
                Map.of("email", ORIGINAL, "is_email_valid", valid, "is_email_verified", verified))));
        assertThat(member.getMailAddressVersion()).isNull();
        verify(recorder).addressChanged(member);
    }

    @Test
    void independentAccountEmailIsNotReplacedOrRevokedByAnotherProviderAddress() {
        Member member = existing(true);
        assertThat(member.confirmMailAddress(ORIGINAL)).isTrue();
        String proof = member.getMailAddressVersion();
        login(AuthProvider.GOOGLE, google("other@workspace.test", true, "workspace.test"));
        assertThat(member.getEmail()).isEqualTo(ORIGINAL);
        assertThat(member.getMailAddressVersion()).isEqualTo(proof);
        verifyNoInteractions(recorder);
    }

    @Test
    void managedLoginCanProveItsCurrentAddressOnly() {
        Member member = existing(true);
        login(AuthProvider.GOOGLE, google("other@workspace.test", true, "workspace.test"));
        assertThat(member.getEmail()).isEqualTo(ORIGINAL);
        assertThat(member.getMailAddressVersion()).isNull();
        verifyNoInteractions(recorder);
        login(AuthProvider.GOOGLE, google(ORIGINAL, true, "workspace.test"));
        assertThat(member.getMailAddressVersion()).hasSize(36);
        verify(recorder).addressChanged(member);
    }
}
