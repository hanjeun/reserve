package kr.it.reserve.member;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.email.service.EmailVerificationService;
import kr.it.reserve.global.security.PwnedPasswordChecker;
import kr.it.reserve.member.dto.MemberSignupRequest;
import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.repository.MarketingConsentHistoryRepository;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MarketingConsentRecorder;
import kr.it.reserve.member.service.MemberService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class MailAddressVerificationTest {
    private static final String ADDRESS = "address@example.test";
    @Mock private MemberRepository members;
    @Mock private EmailVerificationService verification;
    @Mock private PasswordEncoder encoder;
    @Mock private PwnedPasswordChecker checker;
    @Mock private MarketingConsentHistoryRepository history;
    @InjectMocks private MemberService service;

    @ParameterizedTest
    @ValueSource(strings = {ADDRESS, "Address@EXAMPLE.test", "  Address@Example.test  "})
    void signupConsumesProofBeforePersistingTheAddressWithTheOriginalConsent(String input) {
        var recorder = mock(MarketingConsentRecorder.class);
        ReflectionTestUtils.setField(service, "consentRecorder", recorder);
        var request = MemberSignupRequest.builder().name("가입 확인").email(input).verificationTicket("a".repeat(43))
                .password("SignupTest123!").passwordConfirm("SignupTest123!").termsAgreed(true).marketingAgreed(true).build();
        when(verification.isEmailVerified(ADDRESS)).thenReturn(true);
        when(members.save(any(Member.class))).thenAnswer(call -> {
            Member member = call.getArgument(0);
            assertThat(member.getEmail()).isEqualTo(ADDRESS);
            assertThat(member.getMailAddressVersion()).hasSize(36);
            assertThat(member.getSecurityContactEmail()).isEqualTo(ADDRESS);
            member.setId(13L);
            return member;
        });
        when(history.save(any(MarketingConsentHistory.class))).thenAnswer(call -> {
            MarketingConsentHistory saved = call.getArgument(0);
            ReflectionTestUtils.setField(saved, "createdAt", LocalDateTime.of(2026, 12, 25, 8, 0));
            return saved;
        });

        assertThat(service.join(request).memberId()).isEqualTo(13L);
        var order = inOrder(verification, members, recorder);
        order.verify(members).findByEmail(ADDRESS);
        order.verify(verification).isEmailVerified(ADDRESS);
        order.verify(verification).consumeVerifiedEmail(ADDRESS, request.getVerificationTicket());
        order.verify(members).save(any(Member.class));
        order.verify(recorder).record(any(MarketingConsentHistory.class));
        verifyNoMoreInteractions(recorder);
    }

    @Test
    void loginAcceptsLegacyCasingButRejectsOtherAddressesMatchedByTheDatabase() {
        var legacy = Member.builder().email("Address@Example.test").build();
        var different = Member.builder().email("Áddress@example.test").build();
        when(members.findByEmailAndDeletedAtIsNull(ADDRESS)).thenReturn(Optional.of(legacy)).thenReturn(Optional.of(different));
        assertThat(service.findByEmail("  ADDRESS@EXAMPLE.TEST ")).isSameAs(legacy);
        assertThat(service.findByEmailOrNull(ADDRESS)).isNull();
    }

    @Test
    void casingAloneLeavesTheOriginalSignedAddressAndProofIntact() {
        var member = Member.builder().email("Address@Example.test").build();
        assertThat(member.confirmMailAddress(ADDRESS)).isTrue();
        String version = member.getMailAddressVersion();
        member.setEmail(ADDRESS);
        assertThat(member.getEmail()).isEqualTo("Address@Example.test");
        assertThat(member.getMailAddressVersion()).isEqualTo(version);
    }

    @Test
    void changingOrRemovingAnAddressInvalidatesTheProofEvenAfterReturningToIt() {
        var member = Member.builder().email(ADDRESS).securityContactEmail(ADDRESS).marketingAgreed(true).build();
        assertThat(member.confirmMailAddress("other@example.test")).isFalse();
        assertThat(member.getMailAddressVersion()).isNull();
        assertThat(member.confirmMailAddress(ADDRESS)).isTrue();
        String first = member.getMailAddressVersion();
        assertThat(UUID.fromString(first).version()).isEqualTo(4);
        member.setEmail("Address@Example.test");
        assertThat(member.confirmMailAddress(ADDRESS)).isFalse();
        assertThat(member.getMailAddressVersion()).isEqualTo(first);
        member.setEmail("other@example.test");
        assertThat(member.getMailAddressVersion()).isNull();
        assertThat(member.getSecurityContactEmail()).isEqualTo(ADDRESS);
        assertThat(member.isMarketingAgreed()).isTrue();
        member.setEmail(ADDRESS);
        assertThat(member.getMailAddressVersion()).isNull();
        assertThat(member.confirmMailAddress(ADDRESS)).isTrue();
        assertThat(member.getMailAddressVersion()).isNotEqualTo(first);
        member.withdraw("withdrawn@reserve.invalid");
        assertThat(member.getMailAddressVersion()).isNull();
        member.setEmail(ADDRESS);
        assertThat(member.confirmMailAddress(ADDRESS)).isFalse();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "invalid", "a@@example.test", "fake@google.local", "fake@reserve.invalid",
            "fake@domain.localhost", "fake@domain.example"})
    void aPlaceholderCannotBecomeAnAddressProof(String address) {
        var member = Member.builder().email(address).build();
        assertThat(member.confirmMailAddress(address)).isFalse();
        assertThat(member.getMailAddressVersion()).isNull();
    }

    @Test
    void internalProofCannotBeReadOrSetThroughJson() throws Exception {
        var mapper = new ObjectMapper();
        var member = mapper.readValue("{\"email\":\"address@example.test\",\"mailAddressVersion\":\"invalid\"}", Member.class);
        assertThat(member.getMailAddressVersion()).isNull();
        member.confirmMailAddress(ADDRESS);
        assertThat(mapper.writeValueAsString(member)).doesNotContain("mailAddressVersion", member.getMailAddressVersion());
        assertThat(Member.class.getMethods()).noneMatch(method -> method.getName().equals("setMailAddressVersion"));
    }
}
