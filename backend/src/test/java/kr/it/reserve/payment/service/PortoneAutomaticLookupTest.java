package kr.it.reserve.payment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.sentry.IScope;
import io.sentry.IScopes;
import io.sentry.ISentryClient;
import io.sentry.ScopeCallback;
import io.sentry.ScopeType;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import io.sentry.SentryOptions;
import kr.it.reserve.config.RestTemplateConfig;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.service.PortoneLookupGate.PauseCause;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static java.util.Map.entry;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class PortoneAutomaticLookupTest {
    private static final String ORDER = "synthetic-order";
    private static final String GET = "https://api.portone.io/payments/" + ORDER + "?storeId=synthetic-store";
    private static final String CANCEL = "https://api.portone.io/payments/" + ORDER + "/cancel";
    private static final String PAID = """
            {"id":"synthetic-order","storeId":"synthetic-store","currency":"KRW","status":"PAID","amount":{"total":1000}}
            """;
    private final AtomicLong now = new AtomicLong(Instant.parse("2026-01-01T00:00:00Z").toEpochMilli());
    private final Clock clock = mock(Clock.class);
    private final RestTemplate http = new RestTemplate();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(http).build();
    private final SimpleMeterRegistry metrics = new SimpleMeterRegistry();
    private final PortoneLookupGate gate = PortoneLookupGate.local(clock);
    private final PortoneService service = service(gate);

    PortoneAutomaticLookupTest() {
        when(clock.millis()).thenAnswer(ignored -> now.get());
        when(clock.instant()).thenAnswer(ignored -> Instant.ofEpochMilli(now.get()));
    }

    private PortoneService service(PortoneLookupGate lookupGate) {
        var client = new PortoneService(http, lookupGate);
        ReflectionTestUtils.setField(client, "storeId", "synthetic-store");
        ReflectionTestUtils.setField(client, "v2Secret", "fixture-secret");
        ReflectionTestUtils.setField(client, "metrics", metrics);
        return client;
    }

    private void advance(Duration duration) { now.addAndGet(duration.toMillis()); }

    @ParameterizedTest
    @CsvSource({"401,authentication", "403,authorization", "429,rate_limit", "503,upstream"})
    void onePauseSendsOneOperatorAlertWithoutTheRequestScope(int status, String expectedCode) {
        try (var sentry = org.mockito.Mockito.mockStatic(Sentry.class)) {
            var scopes = mock(IScopes.class);
            var requestScope = mock(IScope.class);
            var client = mock(ISentryClient.class);
            sentry.when(Sentry::isEnabled).thenReturn(true);
            sentry.when(Sentry::getCurrentScopes).thenReturn(scopes);
            when(requestScope.getOptions()).thenReturn(new SentryOptions());
            doAnswer(call -> {
                call.getArgument(1, ScopeCallback.class).run(requestScope);
                return null;
            }).when(scopes).configureScope(eq(ScopeType.COMBINED), any());
            when(requestScope.getClient()).thenReturn(client);

            server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.valueOf(status))
                    .body("synthetic provider detail"));
            automaticDeferred();
            automaticDeferred();
            server.verify();

            var alert = ArgumentCaptor.forClass(IScope.class);
            verify(client).captureMessage(eq("Automatic PortOne checks suspended"), eq(SentryLevel.ERROR), alert.capture());
            assertThat(alert.getValue().getRequest()).isNull();
            assertThat(alert.getValue().getUser()).isNull();
            assertThat(alert.getValue().getBreadcrumbs()).isEmpty();
            assertThat(alert.getValue().getTags()).containsOnly(entry("reason", expectedCode));
        }
    }

    private void automaticDeferred() {
        assertThatThrownBy(() -> service.getAutomaticPaymentInfo(ORDER))
                .isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
    }

    private void expectPaid() {
        server.expect(requestTo(GET)).andExpect(method(HttpMethod.GET)).andRespond(withSuccess(PAID, MediaType.APPLICATION_JSON));
    }

    @ParameterizedTest
    @EnumSource(value = HttpStatus.class, names = {"UNAUTHORIZED", "FORBIDDEN"})
    void oneAccessRejectionSuspendsOtherOrdersAndManualSuccessCannotReleaseThePause(HttpStatus status) {
        server.expect(requestTo(GET)).andRespond(withStatus(status));
        expectPaid();
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.NOT_FOUND).body("{\"type\":\"PAYMENT_NOT_FOUND\"}"));
        expectPaid();

        automaticDeferred();
        assertThatThrownBy(() -> service.getAutomaticPaymentInfo("another-order"))
                .isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        assertThat(service.getPaymentInfo(ORDER).isPaid()).isTrue();
        advance(Duration.ofMinutes(30).minusMillis(1));
        automaticDeferred();
        advance(Duration.ofMillis(1));
        assertThatThrownBy(() -> service.getAutomaticPaymentInfo(ORDER)).isInstanceOfSatisfying(PaymentException.class,
                missing -> assertThat(missing.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThat(service.getAutomaticPaymentInfo(ORDER).isPaid()).isTrue();
        assertThat(metrics.get("reserve.payment.pg.lookups").tags("mode", "automatic", "decision", "suppressed").counter().count()).isEqualTo(2);
        assertThat(metrics.get("reserve.payment.pg.lookups").tags("mode", "probe", "decision", "sent").counter().count()).isOne();
        server.verify();
    }

    @Test
    void onlyCurrentProbeCanRecoverAndFailedProbePreservesTheLongerCooldown() {
        var early = gate.acquire();
        gate.pause(early, PortoneLookupGate.AUTHENTICATION_DELAY, PauseCause.AUTHENTICATION);
        gate.recovered(early);
        advance(Duration.ofMinutes(30));
        var crashed = gate.acquire();
        assertThat(crashed.probing()).isTrue();
        assertThatThrownBy(gate::acquire).isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        advance(Duration.ofMinutes(2));
        var replacement = gate.acquire();
        assertThatThrownBy(() -> gate.recovered(crashed)).isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        gate.pause(replacement, Duration.ofMinutes(1), PauseCause.TRANSPORT);
        advance(Duration.ofMinutes(60).minusMillis(1));
        assertThatThrownBy(gate::acquire).isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        advance(Duration.ofMillis(1));
        gate.recovered(gate.acquire());
        assertThat(gate.acquire().probing()).isFalse();
    }

    @Test
    void retryAfterSecondsOrHttpDateProtectOtherAutomaticWorkAndBad404IsUncertain() {
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS).header(HttpHeaders.RETRY_AFTER, "7200"));
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.NOT_FOUND).body("{\"type\":\"STORE_NOT_FOUND\"}"));
        automaticDeferred();
        advance(Duration.ofMinutes(119));
        automaticDeferred();
        advance(Duration.ofMinutes(1));
        automaticDeferred();
        automaticDeferred();
        String httpDate = DateTimeFormatter.RFC_1123_DATE_TIME.format(clock.instant().plusSeconds(600).atZone(ZoneOffset.UTC));
        assertThat(gate.rateLimitDelay(httpDate)).isBetween(Duration.ofSeconds(600), Duration.ofSeconds(601));
        assertThat(gate.rateLimitDelay("bad-date")).isEqualTo(Duration.ofMinutes(1));
        server.verify();
    }

    @Test
    void unknownStatusInSuccessfulProbeKeepsOtherOrdersPaused() {
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        String futureState = PAID.replace("\"PAID\"", "\"FUTURE_STATUS\"");
        server.expect(requestTo(GET)).andRespond(withSuccess(futureState, MediaType.APPLICATION_JSON));
        server.expect(requestTo(GET)).andRespond(withSuccess(futureState, MediaType.APPLICATION_JSON));
        automaticDeferred();
        advance(PortoneLookupGate.AUTHENTICATION_DELAY);
        automaticDeferred();
        assertThat(service.getPaymentInfo(ORDER).getStatus()).isEqualTo("FUTURE_STATUS");
        assertThatThrownBy(() -> service.getAutomaticPaymentInfo("another-order"))
                .isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{\"id\":\"wrong-order\",\"storeId\":\"synthetic-store\",\"currency\":\"KRW\",\"status\":\"PAID\"}"})
    void unusableProbeBodyIsDeferredWithoutAnOrderObservation(String body) {
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.FORBIDDEN));
        server.expect(requestTo(GET)).andRespond(withSuccess(body, MediaType.APPLICATION_JSON));
        automaticDeferred();
        advance(PortoneLookupGate.AUTHENTICATION_DELAY);
        automaticDeferred();
        automaticDeferred();
        server.verify();
    }

    @Test
    void deferredRefundUsesOnlyOneReadProbeAndPreservesTheIdempotentPost() {
        server.expect(requestTo(GET)).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        expectPaid();
        server.expect(requestTo(CANCEL)).andExpect(method(HttpMethod.POST)).andExpect(header("Idempotency-Key", "\"synthetic-refund-01\""))
                .andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        automaticDeferred();
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> service.cancelPayment(ORDER, 1000, "fixture", "synthetic-refund-01"))
                    .isInstanceOf(PortoneService.RequestNotSentException.class);
            if (i == 0) advance(Duration.ofMinutes(30));
        }
        assertThat(service.cancelPayment(ORDER, 1000, "fixture", "synthetic-refund-01")).isNotNull();
        server.verify();
    }

    @ParameterizedTest
    @EnumSource(value = HttpStatus.class, names = {"UNAUTHORIZED", "FORBIDDEN"})
    void upstreamRejectionAfterRefundDispatchIsNeverClassifiedAsUnsent(HttpStatus status) {
        server.expect(requestTo(CANCEL)).andRespond(withStatus(status));
        assertThatThrownBy(() -> service.cancelPayment(ORDER, 1000, "fixture", "synthetic-refund-01"))
                .isInstanceOf(PaymentException.class).isNotInstanceOf(PortoneService.RequestNotSentException.class);
        automaticDeferred();
        server.verify();
    }

    @Test
    void unavailableSharedStateDefersAutomaticReadsAndRefundsWhileManualVerificationStillWorks() {
        var shared = new PortoneLookupGate(clock, mock(StringRedisTemplate.class), RedisNamespace.PRODUCTION, "synthetic-store", true);
        var node = service(shared);
        expectPaid();
        assertThatThrownBy(() -> node.getAutomaticPaymentInfo(ORDER)).isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
        assertThatThrownBy(() -> node.cancelPayment(ORDER, 1000, "fixture", "synthetic-refund-01"))
                .isInstanceOf(PortoneService.RequestNotSentException.class);
        assertThat(node.getPaymentInfo(ORDER).isPaid()).isTrue();
        server.verify();
    }

    @ParameterizedTest
    @CsvSource({"4,3", "1,1"})
    @Timeout(15)
    void automaticWorkReservesForegroundCapacityAndCannotTakeAProbeBeforeGettingItsSlots(int total, int automatic) throws Exception {
        var transport = mock(RestTemplate.class);
        var client = new PortoneService(transport, gate);
        ReflectionTestUtils.setField(client, "storeId", "synthetic-store");
        ReflectionTestUtils.setField(client, "v2Secret", "fixture-secret");
        ReflectionTestUtils.setField(client, "maxConcurrentRequests", total);
        ReflectionTestUtils.invokeMethod(client, "checkPortoneConfig");
        var entered = new CountDownLatch(automatic);
        var release = new CountDownLatch(1);
        var mapper = new ObjectMapper();
        when(transport.exchange(any(URI.class), eq(HttpMethod.GET), any(HttpEntity.class), eq(PortoneV2PaymentResponse.class)))
                .thenAnswer(invocation -> {
                    URI request = invocation.getArgument(0);
                    String order = request.getPath().substring("/payments/".length());
                    if (order.equals(ORDER)) {
                        entered.countDown();
                        if (!release.await(8, TimeUnit.SECONDS)) throw new AssertionError("Test lookup timed out");
                    }
                    return ResponseEntity.ok(mapper.readValue(PAID.replace(ORDER, order), PortoneV2PaymentResponse.class));
                });
        try (var workers = Executors.newFixedThreadPool(automatic)) {
            var inFlight = new ArrayList<Future<PortoneV2PaymentResponse>>();
            try {
                for (int i = 0; i < automatic; i++) inFlight.add(workers.submit(() -> client.getAutomaticPaymentInfo(ORDER)));
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                if (total > 1) assertThat(client.getPaymentInfo("manual-order").isPaid()).isTrue();
                else assertThatThrownBy(() -> client.getPaymentInfo("manual-order")).isInstanceOf(PortoneService.RequestNotSentException.class);
                gate.pause(PortoneLookupGate.Permit.NORMAL, PortoneLookupGate.AUTHENTICATION_DELAY, PauseCause.AUTHENTICATION);
                advance(PortoneLookupGate.AUTHENTICATION_DELAY);
                assertThatThrownBy(() -> client.getAutomaticPaymentInfo("blocked-order"))
                        .isInstanceOf(PortoneService.AutomaticLookupDeferredException.class);
            } finally {
                release.countDown();
            }
            for (var result : inFlight) assertThat(result.get(3, TimeUnit.SECONDS).isPaid()).isTrue();
        }
        var next = gate.acquire();
        assertThat(next.probing()).isTrue();
        gate.recovered(next);
    }

    @Test
    void onlyThePortoneTransportUsesTheExtendedReadTimeout() {
        var config = new RestTemplateConfig();
        var mapper = new ObjectMapper();
        assertThat(ReflectionTestUtils.getField(config.portoneRestTemplate(mapper).getRequestFactory(), "readTimeout")).isEqualTo(60_000);
        assertThat(ReflectionTestUtils.getField(config.restTemplate(mapper).getRequestFactory(), "readTimeout")).isEqualTo(10_000);
    }
}
