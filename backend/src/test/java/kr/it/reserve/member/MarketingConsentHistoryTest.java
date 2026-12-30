package kr.it.reserve.member;

import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.repository.MarketingConsentHistoryRepository;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MarketingConsentRecorder;
import kr.it.reserve.member.service.MemberService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MarketingConsentHistoryTest {

    @Mock private MemberRepository memberRepository;
    @Mock private MarketingConsentHistoryRepository historyRepository;
    @InjectMocks private MemberService memberService;

    private Member member;

    private MarketingConsentHistory audited(MarketingConsentHistory history) {
        var instant = Instant.parse("2026-12-28T15:00:01Z");
        ReflectionTestUtils.setField(history, "createdAt", LocalDateTime.ofInstant(instant, ZoneId.systemDefault()));
        return history;
    }

    @BeforeEach
    void setUp() {
        member = Member.builder()
                .id(13L)
                .name("동의 사용자")
                .email("consent@example.com")
                .marketingAgreed(false)
                .build();
        when(memberRepository.findActiveByIdForUpdate(13L)).thenReturn(Optional.of(member));
    }

    @Test
    void recordsASettingsTransitionWithPolicyVersion() {
        when(memberRepository.save(member)).thenReturn(member);

        when(historyRepository.save(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> audited(call.getArgument(0)));
        var updated = memberService.updateMarketingConsent(13L, true);
        assertThat(updated.getMarketingConsentOn()).isEqualTo(LocalDate.of(2026, 12, 29));

        ArgumentCaptor<MarketingConsentHistory> captor = ArgumentCaptor.forClass(MarketingConsentHistory.class);
        verify(historyRepository).save(captor.capture());
        assertThat(captor.getValue().isAgreed()).isTrue();
        assertThat(captor.getValue().getSource()).isEqualTo(MarketingConsentHistory.Source.SETTINGS);
        assertThat(captor.getValue().getPolicyVersion())
                .isEqualTo(MarketingConsentHistory.CURRENT_POLICY_VERSION);
    }

    @Test
    void repeatedIdenticalRequestsDoNotSpamTheHistory() {
        memberService.updateMarketingConsent(13L, false);

        verify(historyRepository, never()).save(org.mockito.ArgumentMatchers.any());
        verify(memberRepository, never()).save(member);
    }

    @Test
    void passesThePersistedConsentToTheOptionalNoticeRecorderOnce() {
        var recorder = mock(MarketingConsentRecorder.class);
        ReflectionTestUtils.setField(memberService, "consentRecorder", recorder);
        var saved = MarketingConsentHistory.create(member, true, MarketingConsentHistory.Source.SETTINGS);
        when(memberRepository.save(member)).thenReturn(member);
        when(historyRepository.save(org.mockito.ArgumentMatchers.any())).thenReturn(audited(saved));
        memberService.updateMarketingConsent(13L, true);
        memberService.updateMarketingConsent(13L, true);
        verify(recorder).record(saved);
    }

    @Test
    void repeatedSocialSignupCannotOverwriteAWithdrawal() {
        member.setTermsAgreed(false);
        when(historyRepository.save(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> audited(call.getArgument(0)));
        var initial = memberService.agreeTerms(13L, true);
        assertThat(initial.marketingAgreed()).isTrue();
        assertThat(initial.marketingConsentOn()).isEqualTo(LocalDate.of(2026, 12, 29));
        assertThat(memberService.agreeTerms(13L, true).marketingConsentOn()).isNull();
        when(memberRepository.save(member)).thenReturn(member);
        assertThat(memberService.updateMarketingConsent(13L, false).isMarketingAgreed()).isFalse();
        assertThatThrownBy(() -> memberService.agreeTerms(13L, true))
                .isInstanceOf(kr.it.reserve.global.error.MemberException.class);
        assertThat(member.isMarketingAgreed()).isFalse();
        verify(historyRepository, org.mockito.Mockito.times(2)).save(org.mockito.ArgumentMatchers.any());
    }

}
