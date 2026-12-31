package kr.it.reserve.assistant;

import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.notification.service.ReservationNotificationService;
import kr.it.reserve.favorite.service.FavoriteService;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.service.StoreService;
import kr.it.reserve.waiting.service.CustomerWaitingService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class LocalAiPilotAccessTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(LocalAiAssistantController.class)
            .withInitializer(app -> {
                var beans = app.getBeanFactory();
                beans.registerSingleton("stores", mock(StoreService.class));
                beans.registerSingleton("search", mock(SearchService.class));
                beans.registerSingleton("reservations", mock(ReservationService.class));
                beans.registerSingleton("favorites", mock(FavoriteService.class));
                beans.registerSingleton("waiting", mock(CustomerWaitingService.class));
                beans.registerSingleton("chats", mock(ChatService.class));
                beans.registerSingleton("notifications", mock(ReservationNotificationService.class));
                beans.registerSingleton("inquiries", mock(AiSupportHandoffs.class));
                beans.registerSingleton("mapper", new ObjectMapper());
                beans.registerSingleton("metrics", new SimpleMeterRegistry());
            });

    @AfterEach
    void logout() { SecurityContextHolder.clearContext(); }

    @Test
    void deploysWithThePilotOffAndRequiresTheProductionSwitch() {
        for (String profile : List.of("prod", "blue", "green")) {
            var production = context.withPropertyValues("spring.profiles.active=" + profile, "reserve.ai.enabled=true");
            production.run(app -> assertThat(app).doesNotHaveBean(LocalAiAssistantController.class));
            production.withPropertyValues("reserve.ai.pilot.enabled=true")
                    .run(app -> assertThat(app).hasSingleBean(LocalAiAssistantController.class));
        }
        context.withPropertyValues("spring.profiles.active=local,blue", "reserve.ai.enabled=true", "reserve.ai.pilot.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(LocalAiAssistantController.class));
        context.withPropertyValues("spring.profiles.active=local", "reserve.ai.pilot.enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(LocalAiAssistantController.class));
        context.withPropertyValues("spring.profiles.active=local", "reserve.ai.enabled=true")
                .run(app -> assertThat(app).hasSingleBean(LocalAiAssistantController.class));
    }

    @Test
    void enablesFaqVectorsOnlyForAnExplicitProductionPilot() {
        var configured = context.withUserConfiguration(ProductionPublicFaqVectorConfiguration.class)
                .withPropertyValues("reserve.ai.pilot.faq-qdrant-host=qdrant.internal.test",
                        "reserve.ai.pilot.faq-qdrant-read-key=fixture-read-key",
                        "reserve.ai.pilot.api-key=fixture-project-key");
        for (String profile : List.of("blue", "green")) {
            var environment = configured.withPropertyValues("spring.profiles.active=" + profile);
            environment.withPropertyValues("reserve.ai.pilot.enabled=true")
                    .run(app -> assertThat(app).doesNotHaveBean(PublicFaqVectorIndex.class));
            environment.withPropertyValues("reserve.ai.pilot.faq-vector-enabled=true")
                    .run(app -> assertThat(app).doesNotHaveBean(PublicFaqVectorIndex.class));
            environment.withPropertyValues("reserve.ai.pilot.enabled=true", "reserve.ai.pilot.faq-vector-enabled=true")
                    .run(app -> assertThat(app).hasSingleBean(PublicFaqVectorIndex.class));
        }
        configured.withPropertyValues("spring.profiles.active=local", "reserve.ai.enabled=true",
                        "reserve.ai.pilot.enabled=true", "reserve.ai.pilot.faq-vector-enabled=true")
                .run(app -> assertThat(app).doesNotHaveBean(PublicFaqVectorIndex.class));
    }

    @Test
    void productionReadinessDoesNotWriteOrRebuildFaqVectors() throws Exception {
        var index = mock(PublicFaqVectorIndex.class);
        when(index.prepare(false)).thenThrow(new IllegalStateException("synthetic outage"));
        new ProductionPublicFaqVectorConfiguration().checkProductionPublicFaqVectorIndex(index).run(null);
        verify(index).prepare(false);
        verifyNoMoreInteractions(index);
    }

    @Test
    void highEffortCanUseTerraOnlyWithTheLocalSwitch() {
        var local = new MockEnvironment().withProperty("reserve.ai.enabled", "true");
        local.setActiveProfiles("local");
        assertThat(AiAssistantAccess.load(local).terraEnabled(local)).isFalse();
        local.withProperty("reserve.ai.terra-enabled", "true");
        assertThat(AiAssistantAccess.load(local).terraEnabled(local)).isTrue();
        var production = pilot().withProperty("reserve.ai.terra-enabled", "true");
        assertThat(AiAssistantAccess.load(production).terraEnabled(production)).isFalse();
    }

    @Test
    void admitsOnlyAllowlistedAdminsForStatusSendAndStop() {
        var access = AiAssistantAccess.load(pilot());
        var model = mock(OpenAiStoreSearch.class);
        var limits = mock(LocalAiTurnLimits.class);
        var mcp = mock(LocalAiMcp.class);
        var controller = new LocalAiAssistantController(mcp, limits, model, access);
        var id = UUID.randomUUID();
        var turn = new LocalAiAssistantController.Turn(id, "안녕하세요", true, "low", null, null);
        for (var member : List.of(member(7, false), member(8, true))) {
            login(member);
            for (Runnable call : List.<Runnable>of(controller::status, () -> controller.search(turn),
                    () -> controller.stream(turn, new MockHttpServletResponse()), () -> controller.streamLocal(turn, new MockHttpServletResponse()),
                    () -> controller.stop(id))) {
                assertThatThrownBy(call::run).isInstanceOfSatisfying(BusinessException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
            }
        }
        verifyNoInteractions(model, limits, mcp);

        login(member(7, true));
        when(model.configured()).thenReturn(true);
        when(limits.configured()).thenReturn(true);
        assertThat(controller.status().getBody().getData()).isEqualTo(new LocalAiAssistantController.Status(true, null, null, true));
        when(limits.providerAvailable()).thenReturn(true);
        assertThat(controller.status().getBody().getData()).isEqualTo(new LocalAiAssistantController.Status(true, "OpenAI", null, true));
        var qwen = mock(LocalQwen.class);
        controller.bindLocalQwen(qwen);
        assertThatThrownBy(() -> controller.streamLocal(turn, new MockHttpServletResponse())).isInstanceOf(BusinessException.class);
        verifyNoInteractions(qwen);
        assertThat(controller.stop(id).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void bindsOnlyThePilotCredentialAndRequiresTheVerifiedWindowAndRestrictedRedis() {
        var env = pilot();
        var expiry = Instant.now().plusSeconds(600).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var verified = expiry.minusSeconds(90);
        env.getPropertySources().addFirst(new SystemEnvironmentPropertySource("pilot-env", Map.of(
                "RESERVE_AI_PILOT_ENABLED", "true", "RESERVE_AI_PILOT_FREE_CREDIT_UNTIL", expiry.toString(),
                "RESERVE_AI_PILOT_VERIFIED_UNTIL", verified.toString(), "RESERVE_AI_PILOT_MAX_REQUESTS", "25",
                "RESERVE_REDIS_USERNAME", "reserve_app", "OPENAI_API_KEY", "local-fixture-key")));
        var access = AiAssistantAccess.load(env);
        assertThat(access.cutoff()).isEqualTo(verified);
        assertThat(access.grantLimit()).isEqualTo(25);
        assertThat(access.apiKey(env)).isEmpty();
        env.withProperty("reserve.ai.pilot.api-key", "pilot-fixture-key");
        assertThat(access.apiKey(env)).isEqualTo("pilot-fixture-key");
        var redis = mock(StringRedisTemplate.class);
        assertThat(access.limits(redis, RedisNamespace.LOCAL, env).configured()).isFalse();
        assertThat(access.limits(redis, RedisNamespace.PRODUCTION, env).configured()).isTrue();
        assertThat(access.limits(redis, RedisNamespace.PRODUCTION, new MockEnvironment()).configured()).isFalse();

        env.getPropertySources().addFirst(new SystemEnvironmentPropertySource("invalid-pilot-env", Map.of(
                "RESERVE_AI_PILOT_VERIFIED_UNTIL", "unverified", "RESERVE_AI_PILOT_MEMBER_IDS", "7,none")));
        var invalid = AiAssistantAccess.load(env);
        assertThat(invalid.allows(member(7, true))).isFalse();
        assertThat(invalid.limits(redis, RedisNamespace.PRODUCTION, env).configured()).isFalse();
        verifyNoInteractions(redis);
    }

    @Test
    void pausesOnlyProviderReservationsUntilOneMinuteAfterAnAccessDenial() {
        var now = Instant.now();
        var expiry = now.plusSeconds(600);
        var clock = mock(Clock.class);
        when(clock.instant()).thenReturn(now);
        when(clock.withZone(ZoneOffset.UTC)).thenReturn(clock);
        when(clock.getZone()).thenReturn(ZoneOffset.UTC);
        var redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), anyList(), any(Object[].class))).thenReturn(0L);
        var limits = new LocalAiTurnLimits(redis, RedisNamespace.PRODUCTION, expiry, expiry.minusSeconds(60), 5, clock);
        limits.pauseForProviderAccess();
        assertThat(limits.configured()).isTrue();
        assertThat(limits.providerAvailable()).isFalse();
        assertThatThrownBy(() -> limits.reserveProvider(7, UUID.randomUUID()))
                .isInstanceOfSatisfying(LocalAiFailure.class, failure -> {
                    assertThat(failure.reason()).isEqualTo(LocalAiFailure.Reason.PROVIDER_PAUSED);
                    assertThat(failure.retryAfterSeconds()).isEqualTo(60);
                });
        when(clock.instant()).thenReturn(now.plusMillis(59999));
        assertThatThrownBy(() -> limits.reserveProvider(8, UUID.randomUUID()))
                .isInstanceOfSatisfying(LocalAiFailure.class, failure -> assertThat(failure.retryAfterSeconds()).isOne());
        verifyNoInteractions(redis);
        limits.reserveLookup(7, UUID.randomUUID());
        verify(redis).execute(any(RedisScript.class), anyList(), any(Object[].class));
        when(clock.instant()).thenReturn(now.plusSeconds(60));
        limits.reserveProvider(7, UUID.randomUUID());
        verify(redis, times(2)).execute(any(RedisScript.class), anyList(), any(Object[].class));
    }

    @Test
    void blocksExpiredWindowsAndRedisFailuresBeforeTheModel() {
        var now = Instant.now();
        var expiry = now.plusSeconds(600);
        var clock = Clock.fixed(now, ZoneOffset.UTC);
        var redis = mock(StringRedisTemplate.class);
        var expired = new LocalAiTurnLimits(redis, RedisNamespace.PRODUCTION, expiry, now, 5, clock);
        assertThat(expired.providerAvailable()).isFalse();
        assertThatThrownBy(() -> expired.acquire(7, UUID.randomUUID()))
                .isInstanceOfSatisfying(LocalAiFailure.class, failure -> assertThat(failure.reason()).isEqualTo(LocalAiFailure.Reason.CREDIT_WINDOW_CLOSED));
        verifyNoInteractions(redis);

        var failed = new LocalAiTurnLimits(redis, RedisNamespace.PRODUCTION, expiry, expiry.minusSeconds(60), 5, clock);
        when(redis.execute(any(RedisScript.class), anyList(), any(Object[].class))).thenThrow(new IllegalStateException("synthetic outage"));
        var model = mock(OpenAiStoreSearch.class);
        var mcp = mock(LocalAiMcp.class);
        when(model.configured()).thenReturn(true);
        var controller = new LocalAiAssistantController(mcp, failed, model, AiAssistantAccess.load(pilot()));
        login(member(7, true));
        var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), "안녕하세요", true, "low", null, null);
        assertThatThrownBy(() -> controller.search(turn)).isInstanceOfSatisfying(BusinessException.class,
                failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        verify(model).configured();
        verifyNoMoreInteractions(model);
        verifyNoInteractions(mcp);
        assertThat(failed.providerAvailable()).isFalse();
    }

    private static MockEnvironment pilot() {
        var env = new MockEnvironment().withProperty("reserve.ai.pilot.enabled", "true")
                .withProperty("reserve.ai.pilot.member-ids", "7");
        env.setActiveProfiles("blue", "prod");
        return env;
    }

    private static Member member(long id, boolean admin) {
        var member = mock(Member.class);
        when(member.getId()).thenReturn(id);
        when(member.isAdmin()).thenReturn(admin);
        return member;
    }

    private static void login(Member member) {
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
    }
}
