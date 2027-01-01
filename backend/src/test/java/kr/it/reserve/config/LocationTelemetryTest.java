package kr.it.reserve.config;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxy;
import ch.qos.logback.core.spi.FilterReply;
import io.sentry.Breadcrumb;
import io.sentry.Hint;
import io.sentry.Sentry;
import io.sentry.SentryEnvelope;
import io.sentry.SentryEnvelopeItem;
import io.sentry.SentryEnvelopeItemHeader;
import io.sentry.SentryEvent;
import io.sentry.SentryItemType;
import io.sentry.SentryOptions;
import io.sentry.spring.boot4.SentryAutoConfiguration;
import io.sentry.transport.ITransport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import java.io.IOException;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class LocationTelemetryTest {
    private final ITransport network = mock(ITransport.class);
    private final LocationSafeSentryTransport.Guard guard =
            new LocationSafeSentryTransport.Guard(network, new SentryOptions().getSerializer());

    private SentryEnvelopeItem item(Object data) {
        SentryEvent event = new SentryEvent();
        event.setExtra("details", data);
        return SentryEnvelopeItem.fromEvent(guard.serializer(), event);
    }

    @Test
    @SuppressWarnings("unchecked")
    void bootInstallsGuardWithoutStartingAnExternalClient() {
        new ApplicationContextRunner()
                .withConfiguration(AutoConfigurations.of(SentryAutoConfiguration.class))
                .withUserConfiguration(LocationSafeSentryTransport.class)
                .withPropertyValues("sentry.dsn=http://synthetic@127.0.0.1:1/1")
                .withInitializer(context -> context.addBeanFactoryPostProcessor(factory -> {
                    for (String name : factory.getBeanDefinitionNames()) factory.getBeanDefinition(name).setLazyInit(true);
                }))
                .run(context -> {
                    var options = new SentryOptions();
                    Sentry.OptionsConfiguration<SentryOptions> setup = context.getBean(
                            "sentryOptionsConfiguration", Sentry.OptionsConfiguration.class);
                    setup.configure(options);
                    assertThat(options.getTransportFactory()).isInstanceOf(LocationSafeSentryTransport.class);
                    assertThat(Sentry.isEnabled()).isFalse();
                });
    }

    @ParameterizedTest
    @ValueSource(strings = {"entX", "entY", "storeLatitude", "currentLng", "rnMgtSn", "JUSO_COORD_API_KEY",
            "/api/address/store-search", "/stores?sort=distance", "q=%256Cat%253Dprivate",
            "l%E2%80%8Bat=private", "ent%25EF%25BC%25B9=private", "\\uff4c\\uff4e\\uff47=private",
            "lat\u200bprivate", "ｓｏｒｔ＝ｄｉｓｔａｎｃｅ",
            "/api/v1/address/store-search", "\\/api\\/v2\\/address\\/search", "{\"sort\":\"distance\"}",
            "JUSO_ADDRESS_API_KEY", "addrLinkApi", "roadAddrPart1", "jibunAddr", "admCd", "udrtYn",
            "buldMnnm", "buldSlno", "ent_x", "EPSG:5179", "eastMetres", "northMetres", "kilometres",
            "DistanceCandidates", "DistanceBand", "{\"east\":\"synthetic\"}", "north=synthetic",
            "https://business.juso.go.kr/", "12.345, 123.456", "910123.456,1800123.456", "좌표값"})
    void rejectsLocationInAnyItemAndNestedLogCause(String token) throws IOException {
        var unsafe = item(Map.of("nested", List.of(Map.of(token, "synthetic"))));
        var envelope = new SentryEnvelope(null, null, List.of(item("backup"), unsafe));
        guard.send(envelope, new Hint());
        verifyNoInteractions(network);
        var event = mock(ILoggingEvent.class);
        var filter = new LocationLogFilter();
        when(event.getFormattedMessage()).thenReturn(token, "request failed");
        assertThat(filter.decide(event)).isEqualTo(FilterReply.DENY);
        var cause = new IllegalArgumentException("error");
        cause.addSuppressed(new RuntimeException(token));
        when(event.getThrowableProxy()).thenReturn(new ThrowableProxy(new RuntimeException(cause)));
        assertThat(filter.decide(event)).isEqualTo(FilterReply.DENY);
    }

    @Test
    void recognisesCountersSvgAndOpaqueIdsWithoutSkippingTheRestOfTheRecord() throws IOException {
        var ratio = (1 << 19) + "/" + (1 << 20);
        var ids = (1 << 19) + "," + (1 << 20);
        var path = "M" + 12.34 + " " + 56.78;
        for (var text : List.of("memory " + ratio, ratio + " bytes", "paymentIds=[" + ids + "]",
                "payment-3lat8-0lon5-8entX3-4entY9-lng7", "<path d=\"" + path + "\"/>")) {
            assertThat(LocationLogFilter.sensitive(text)).isFalse();
            var envelope = new SentryEnvelope(null, null, item(text));
            var hint = new Hint();
            guard.send(envelope, hint);
            verify(network).send(envelope, hint);
            assertThat(LocationLogFilter.sensitive(text + " entY=private")).isTrue();
            assertThat(LocationLogFilter.sensitive(text + " point=" + ids)).isTrue();
        }
        assertThat(LocationLogFilter.sensitive(ids)).isTrue();
        assertThat(LocationLogFilter.sensitive(ratio)).isTrue();
        assertThat(LocationLogFilter.sensitive("ids=" + ratio)).isTrue();
        assertThat(LocationLogFilter.sensitive("memory=" + ids)).isTrue();
        assertThat(LocationLogFilter.sensitive("grids=[" + ids + "]")).isTrue();
    }

    @Test
    void onlyRemovesPriorSensitiveBreadcrumbsAndRechecksTheWholeEnvelope() throws Exception {
        var event = new SentryEvent();
        event.setExtra("failure", "payment 500");
        event.addBreadcrumb(Breadcrumb.info("checkout"));
        event.addBreadcrumb(Breadcrumb.http("/api/v1/address/store-search", "GET"));
        var companion = item("safe");
        var envelope = new SentryEnvelope(null, null, List.of(companion, SentryEnvelopeItem.fromEvent(guard.serializer(), event)));
        var hint = new Hint();
        guard.send(envelope, hint);
        var sent = ArgumentCaptor.forClass(SentryEnvelope.class);
        verify(network).send(sent.capture(), same(hint));
        var items = sent.getValue().getItems().iterator();
        assertThat(items.next()).isSameAs(companion);
        var cleaned = items.next();
        assertThat(cleaned.getHeader().getLength()).isEqualTo(cleaned.getData().length);
        var received = cleaned.getEvent(guard.serializer());
        assertThat(received.getExtra("failure")).isEqualTo("payment 500");
        assertThat(received.getBreadcrumbs()).extracting(Breadcrumb::getMessage).containsExactly("checkout");
        assertThat(event.getBreadcrumbs()).hasSize(2);

        event.setExtra("entX", "private");
        guard.send(new SentryEnvelope(null, null, SentryEnvelopeItem.fromEvent(guard.serializer(), event)), hint);
        verifyNoMoreInteractions(network);
    }

    @Test
    void rejectsBinaryOrUnreadableContentBeforeQueueing() throws Exception {
        var opaque = mock(SentryEnvelopeItem.class);
        when(opaque.getHeader()).thenReturn(new SentryEnvelopeItemHeader(
                SentryItemType.Attachment, 0, null, null, null, null, null), item("test").getHeader());
        when(opaque.getData()).thenThrow(new IOException("no content")).thenReturn(new byte[]{(byte) 0xff}, new byte[0]);
        var envelope = new SentryEnvelope(null, null, opaque);
        for (int i = 0; i < 4; i++) guard.send(envelope, new Hint());
        verify(opaque, times(3)).getData();
        verifyNoInteractions(network);
    }

    @Test
    void filtersLoggerMetadataWithoutLosingGenericRefreshWarnings() {
        var filter = new LocationLogFilter();
        var event = mock(ILoggingEvent.class);
        when(event.getLoggerName()).thenReturn("request.entY", "kr.it.reserve.store.service.JusoDistanceIndex");
        when(event.getFormattedMessage()).thenReturn("Request failed", "Some reviewed stores could not be refreshed", "entY");
        assertThat(filter.decide(event)).isEqualTo(FilterReply.DENY);
        assertThat(filter.decide(event)).isEqualTo(FilterReply.NEUTRAL);
        assertThat(filter.decide(event)).isEqualTo(FilterReply.DENY);
    }

    @Test
    void normalAlertsKeepTransportAndLogging() throws IOException {
        var normal = "Payment failed, backup latency 103 ms";
        var envelope = new SentryEnvelope(null, null, item(normal));
        var hint = new Hint();
        guard.send(envelope, hint);
        verify(network).send(envelope, hint);
        var event = mock(ILoggingEvent.class);
        when(event.getFormattedMessage()).thenReturn(normal);
        assertThat(new LocationLogFilter().decide(event)).isEqualTo(FilterReply.NEUTRAL);
    }
}
