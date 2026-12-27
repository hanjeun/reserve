package kr.it.reserve.member.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;

class PublicBadgeAvailabilityTest {
    private static final Instant NOW = Instant.parse("2026-12-04T03:00:00Z");

    private record PublicIdentity(boolean verifiedBusiness, MemberBadges badges) {
        static PublicIdentity forOwner(Member owner) {
            return new PublicIdentity(MemberBadges.hasVisibleBusinessVerification(owner), MemberBadges.visibleFor(owner, NOW));
        }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(DisabledPublicPlanBadges.class)
            .withPropertyValues("reserve.business-plan.enabled=false");

    @Test
    void disablingCheckoutKeepsStoreVerificationAndTheChosenProBadgeInTheResponse() {
        runner.run(context -> {
            assertThat(context).doesNotHaveBean(DisabledPublicPlanBadges.class);
            var mapper = new ObjectMapper();
            JsonNode data = mapper.valueToTree(PublicIdentity.forOwner(activeOwner(true)));
            assertThat(data.path("verifiedBusiness").asBoolean()).isTrue();
            assertThat(data.path("badges").path("pro").asBoolean()).isTrue();
            assertThat(data.path("badges").path("verifiedBusiness").asBoolean()).isFalse();
        });
    }

    @Test
    void publicPreferenceAndExpiryContinueToControlTheBadge() {
        var hidden = PublicIdentity.forOwner(activeOwner(false));
        assertThat(hidden.verifiedBusiness()).isFalse();
        assertThat(hidden.badges()).isNull();

        var owner = activeOwner(true);
        owner.setBusinessProUntil(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC));
        var expired = PublicIdentity.forOwner(owner);
        assertThat(expired.verifiedBusiness()).isTrue();
        assertThat(expired.badges()).isEqualTo(new MemberBadges(false, true, false));
    }

    @Test
    void onlyAnExplicitPublicBadgeSettingAppliesGlobalSuppression() {
        runner.withPropertyValues("reserve.public-badges.enabled=false").run(context -> {
            var module = context.getBean(DisabledPublicPlanBadges.class);
            JsonNode data = new ObjectMapper().registerModule(module).valueToTree(PublicIdentity.forOwner(activeOwner(true)));
            assertThat(data.has("verifiedBusiness")).isFalse();
            assertThat(data.has("badges")).isFalse();
        });
    }

    @Test
    void administratorsCanShowBothOneOrNeitherWithoutGainingBusinessVerification() {
        var admin = Member.builder().id(9L).role(Role.ADMIN)
                .businessProUntil(LocalDateTime.ofInstant(NOW.plusSeconds(3600), ZoneOffset.UTC)).build();
        assertThat(MemberBadges.preferenceFor(admin, NOW)).isEqualTo(PublicBadgePreference.BOTH);
        assertThat(MemberBadges.visibleFor(admin, NOW)).isEqualTo(new MemberBadges(true, false, true));
        admin.setPublicBadgePreference(PublicBadgePreference.ADMINISTRATOR);
        assertThat(MemberBadges.visibleFor(admin, NOW)).isEqualTo(new MemberBadges(true, false, false));
        admin.setPublicBadgePreference(PublicBadgePreference.PRO);
        assertThat(MemberBadges.visibleFor(admin, NOW)).isEqualTo(new MemberBadges(false, false, true));
        admin.setPublicBadgesVisible(false);
        assertThat(MemberBadges.visibleFor(admin, NOW)).isNull();
        assertThat(MemberBadges.hasVisibleBusinessVerification(admin)).isFalse();
    }

    private static Member activeOwner(boolean visible) {
        return Member.builder().id(8L).role(Role.BUSINESS).publicBadgesVisible(visible)
                .publicBadgePreference(PublicBadgePreference.PRO)
                .businessProUntil(LocalDateTime.ofInstant(NOW.plusSeconds(3600), ZoneOffset.UTC)).build();
    }
}
