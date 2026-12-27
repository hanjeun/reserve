package kr.it.reserve.global.ratelimit;

import kr.it.reserve.global.ratelimit.ResourceRateLimiter.BusinessRegistry;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter.Upload;
import kr.it.reserve.global.redis.RedisFailureBackoff;
import kr.it.reserve.global.redis.RedisNamespace;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.HttpStatus;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.mock.env.MockEnvironment;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

import static kr.it.reserve.global.ratelimit.ResourceRateLimiter.AuthEmail.PASSWORD_RESET;
import static kr.it.reserve.global.ratelimit.ResourceRateLimiter.AuthEmail.SIGNUP;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class ResourceRateLimiterTest {
    private static final int MIB = 1024 * 1024;
    private final TestClock clock = new TestClock();
    private final ResourceRateLimiter limits = new ResourceRateLimiter(null, clock, new byte[32]);

    @Test
    void disabledProductionKeepsExistingMailLimitsWithoutUsingRedis() {
        RedisResourceRateLimiter shared = mock(RedisResourceRateLimiter.class);
        var legacy = applicationLimits(false, shared);
        for (int i = 0; i < 10; i++) legacy.adminMail(1);
        reject(60, () -> legacy.adminMail(1));
        for (int i = 0; i < 4; i++) legacy.authEmail(PASSWORD_RESET, "guest@example.test");
        reject(600, () -> legacy.authEmail(PASSWORD_RESET, "Guest@Example.test"));
        legacy.upload(1, Upload.FEED, 1, 1).run();
        verifyNoInteractions(shared);
    }

    @Test
    void enabledProductionWithoutSharedRedisDoesNotUseLocalLimits() {
        var checked = applicationLimits(true, null);
        assertThatThrownBy(() -> checked.authEmail(SIGNUP, "sample@example.test"))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> checked.guestUpload("192.0.2.1", Upload.OTHER, 1, 1))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> checked.storeAi(ResourceRateLimiter.StoreAi.PREVIEW, 15, 31))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void registryRequiresSharedLimitsEvenWithoutUploadLimits() {
        var shared = mock(RedisResourceRateLimiter.class);
        var checked = applicationLimits(false, shared, "local");
        checked.businessRegistry(ResourceRateLimiter.BusinessRegistry.SEARCH, 1);
        verify(shared).acquire(eq("business-registry:1"), eq("SEARCH"), anyString(),
                eq(new ResourceRateLimiter.Usage(0, 0)), anyList(), eq(false));
        assertThatThrownBy(() -> applicationLimits(false, null, "local")
                .businessRegistry(ResourceRateLimiter.BusinessRegistry.SEARCH, 1))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void guestAttachmentsHaveAnIpBudgetWithIndependentMemberIdentity() {
        limits.guestUpload("192.0.2.1", Upload.OTHER, 50, 50).run();
        reject(86_400, () -> limits.guestUpload("192.0.2.1", Upload.OTHER, 1, 1));
        limits.guestUpload("192.0.2.2", Upload.OTHER, 1, 1).run();
        upload(1, Upload.OTHER, 1, 1);
    }

    @Test
    void storeAiLimitsSavingAndPreviewSeparatelyByStoreAndMember() {
        for (int i = 0; i < 2; i++) limits.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 31);
        reject(60, () -> limits.storeAi(ResourceRateLimiter.StoreAi.SAVE, 16, 31));
        limits.storeAi(ResourceRateLimiter.StoreAi.PREVIEW, 15, 31);
        for (int i = 0; i < 2; i++) limits.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 32);
        reject(60, () -> limits.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 33));
        clock.at(60);
        limits.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 31);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void localStoreAiSavesAndPreviewsWithRedisConfiguredButUnavailable(boolean hasSharedBean) {
        var shared = hasSharedBean ? mock(RedisResourceRateLimiter.class) : null;
        var checked = applicationLimits(true, shared, "local");

        checked.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 31);
        checked.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 31);
        assertThatThrownBy(() -> checked.storeAi(ResourceRateLimiter.StoreAi.SAVE, 15, 31))
                .isInstanceOfSatisfying(ResourceLimitException.class, failure -> {
                    assertThat(failure.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(failure.retryAfterSeconds()).isBetween(1L, 60L);
                });
        for (int i = 0; i < 6; i++) checked.storeAi(ResourceRateLimiter.StoreAi.PREVIEW, 15, 31);
        assertThatThrownBy(() -> checked.storeAi(ResourceRateLimiter.StoreAi.PREVIEW, 15, 31))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        if (shared != null) verifyNoInteractions(shared);
    }

    private static ResourceRateLimiter applicationLimits(boolean enabled, RedisResourceRateLimiter shared) {
        return applicationLimits(enabled, shared, "prod");
    }

    private static ResourceRateLimiter applicationLimits(boolean enabled, RedisResourceRateLimiter shared, String profile) {
        var beans = new StaticListableBeanFactory();
        if (shared != null) beans.addBean("shared", shared);
        var environment = new MockEnvironment().withProperty("reserve.resource-limits.enabled", Boolean.toString(enabled))
                .withProperty("reserve.redis.enabled", "true");
        environment.setActiveProfiles(profile);
        return new ResourceRateLimiter(beans.getBeanProvider(RedisResourceRateLimiter.class), "synthetic-resource-limit-test".repeat(3), new RateLimiter(), environment);
    }

    @Test
    void authEmailUsesNormalizedRecipientAndSeparatePurposesAcrossAllThreeWindows() {
        limits.authEmail(SIGNUP, "Member@Example.test");
        reject(60, () -> limits.authEmail(SIGNUP, " member@example.test "));
        limits.authEmail(PASSWORD_RESET, "member@example.test");
        for (long at : new long[]{60, 120, 3600, 3660, 3720}) {
            clock.at(at);
            limits.authEmail(SIGNUP, "member@example.test");
            if (at == 120) {
                reject(3480, () -> limits.authEmail(SIGNUP, "member@example.test"));
            }
        }
        clock.at(7200);
        reject(79_200, () -> limits.authEmail(SIGNUP, "member@example.test"));
        clock.at(86_400);
        limits.authEmail(SIGNUP, "member@example.test");
    }

    @Test
    void adminMailUsesMinuteHourAndDayWindowsPerAdmin() {
        send(15, 4);
        reject(60, () -> limits.adminMail(15));
        limits.adminMail(16);
        for (int minute = 1; minute < 5; minute++) {
            clock.at(minute * 60L);
            send(15, 4);
        }
        reject(3360, () -> limits.adminMail(15));
        for (int minute = 0; minute < 5; minute++) {
            clock.at(3600 + minute * 60L);
            send(15, 4);
        }
        for (int minute = 0; minute < 3; minute++) {
            clock.at(7200 + minute * 60L);
            send(15, minute == 2 ? 2 : 4);
        }
        reject(79_080, () -> limits.adminMail(15));
    }

    @Test
    void unavailableSharedLimiterDoesNotSwitchToLocalAdmission() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), anyList(), any(Object[].class)))
                .thenThrow(new RedisConnectionFailureException("synthetic outage"));
        var shared = new RedisResourceRateLimiter(redis, new RedisFailureBackoff(), RedisNamespace.LOCAL);
        var checked = new ResourceRateLimiter(shared, clock, new byte[32]);

        assertThatThrownBy(() -> checked.upload(1, Upload.CHAT, 1, 1))
                .isInstanceOfSatisfying(ResourceLimitException.class, failure -> {
                    assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(failure.retryAfterSeconds()).isEqualTo(5);
                });
        assertThatThrownBy(() -> checked.adminMail(1)).isInstanceOfSatisfying(ResourceLimitException.class,
                failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void globalFileCountIncludesMultipleRoutesAndIgnoresRejectedRequests() {
        for (int batch = 0; batch < 7; batch++) upload(1, Upload.OTHER, 6, 6);
        upload(1, Upload.FEED, 6, 6);
        reject(86_400, () -> upload(1, Upload.CHAT, 3, 3));
        upload(1, Upload.CHAT, 2, 2);
        reject(86_400, () -> upload(1, Upload.PROFILE, 1, 1));
        upload(2, Upload.PROFILE, 1, 1);
        clock.at(86_399);
        reject(1, () -> upload(1, Upload.PROFILE, 1, 1));
        clock.at(86_400);
        upload(1, Upload.PROFILE, 1, 1);
    }

    @Test
    void globalBytesIncludeEveryFileInOneRequest() {
        for (int batch = 0; batch < 14; batch++) upload(1, Upload.OTHER, 1, 7 * MIB);
        reject(86_400, () -> upload(1, Upload.REVIEW, 2, 2 * MIB + 1));
        upload(1, Upload.REVIEW, 2, 2 * MIB);
        reject(86_400, () -> upload(1, Upload.CHAT, 1, 1));
    }

    @Test
    void releasesOnlyTheCompletedUploadWithoutReturningItsFileBudget() {
        Runnable first = limits.upload(1, Upload.FEED, 6, 6);
        Runnable second = limits.upload(1, Upload.CHAT, 1, 1);
        reject(2, () -> upload(1, Upload.OTHER, 1, 1));
        first.run();
        first.run();
        reject(60, () -> upload(1, Upload.FEED, 3, 3));
        Runnable third = limits.upload(1, Upload.OTHER, 1, 1);
        reject(2, () -> upload(1, Upload.OTHER, 1, 1));
        second.run();
        third.run();
        upload(1, Upload.OTHER, 1, 1);
    }

    @Test
    void feedPhotosAndChatAttachmentsHaveIndependentFileWindows() {
        upload(1, Upload.FEED, 6, 6);
        upload(1, Upload.FEED, 2, 2);
        upload(1, Upload.CHAT, 6, 6);
        upload(2, Upload.CHAT, 6, 6);
        reject(60, () -> upload(2, Upload.CHAT, 1, 1));
        clock.at(60);
        upload(1, Upload.FEED, 8, 8);
        upload(2, Upload.CHAT, 6, 6);
        clock.at(120);
        upload(1, Upload.FEED, 4, 4);
        upload(2, Upload.CHAT, 6, 6);
        reject(3480, () -> upload(1, Upload.FEED, 1, 1));
        clock.at(180);
        upload(2, Upload.CHAT, 2, 2);
        reject(3420, () -> upload(2, Upload.CHAT, 1, 1));
        clock.at(3600);
        upload(2, Upload.CHAT, 6, 6);
        clock.at(3660);
        upload(2, Upload.CHAT, 4, 4);
        reject(82_740, () -> upload(2, Upload.CHAT, 1, 1));
    }

    @ParameterizedTest
    @CsvSource({"REVIEW, 5, 15", "PROFILE, 2, 5", "STORE, 3, 10"})
    void photoSaveWindowsCountRequestsWhileDailyFileBudgetCountsFiles(Upload kind, int shortQuota, int dailyQuota) {
        for (int index = 0; index < shortQuota; index++) upload(1, kind, 2, 2);
        reject(600, () -> upload(1, kind, 1, 1));
        for (int index = shortQuota; index < dailyQuota; index++) {
            clock.at(index * 600L);
            upload(1, kind, 2, 2);
        }
        clock.at(dailyQuota * 600L);
        reject(86_400 - dailyQuota * 600L, () -> upload(1, kind, 1, 1));
        upload(1, Upload.FEED, 1, 1);
    }

    private void send(long admin, int count) {
        for (int i = 0; i < count; i++) limits.adminMail(admin);
    }

    private void upload(long member, Upload kind, int count, long bytes) {
        limits.upload(member, kind, count, bytes).run();
    }

    private static void reject(long seconds, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOfSatisfying(ResourceLimitException.class, failure -> {
            assertThat(failure.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
            assertThat(failure.retryAfterSeconds()).isEqualTo(seconds);
        });
    }

    private static final class TestClock extends Clock {
        private Instant time = Instant.EPOCH;
        void at(long seconds) { time = Instant.ofEpochSecond(seconds); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(time, zone); }
        @Override public Instant instant() { return time; }
    }

    @Test
    void disabledProductionUploadsWithoutUsingRedis() {
        RedisResourceRateLimiter shared = mock(RedisResourceRateLimiter.class);
        var legacy = applicationLimits(false, shared);
        legacy.upload(1, Upload.FEED, 1, 1).run();
        verifyNoInteractions(shared);
    }

    @Test
    void businessRegistryUsesSeparateRequestWindowsWithoutHoldingAnUploadLease() {
        for (int lookup = 0; lookup < 6; lookup++) limits.businessRegistry(BusinessRegistry.SEARCH, 1);
        reject(60, () -> limits.businessRegistry(BusinessRegistry.SEARCH, 1));
        for (int check = 0; check < 3; check++) limits.businessRegistry(BusinessRegistry.CHECK, 1);
        reject(60, () -> limits.businessRegistry(BusinessRegistry.CHECK, 1));
        limits.businessRegistry(BusinessRegistry.SEARCH, 2);
        clock.at(60);
        limits.businessRegistry(BusinessRegistry.SEARCH, 1);
    }

    @Test
    void businessRegistryRequiresSharedProductionLimitsWhenUploadLimitsAreDisabled() {
        RedisResourceRateLimiter shared = mock(RedisResourceRateLimiter.class);
        var checked = applicationLimits(false, shared);
        checked.upload(1, Upload.FEED, 1, 1).run();
        checked.businessRegistry(BusinessRegistry.CHECK, 1);
        verify(shared).acquire(eq("business-registry:1"), eq("CHECK"), anyString(),
                eq(new ResourceRateLimiter.Usage(0, 0)), anyList(), eq(false));
        verifyNoMoreInteractions(shared);

        assertThatThrownBy(() -> applicationLimits(false, null).businessRegistry(BusinessRegistry.SEARCH, 1))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void storeAiRequiresSharedProductionLimitsWhenUploadsAreDisabled() {
        assertThatThrownBy(() -> applicationLimits(false, null).storeAi(ResourceRateLimiter.StoreAi.PREVIEW, 15, 31))
                .isInstanceOfSatisfying(ResourceLimitException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
