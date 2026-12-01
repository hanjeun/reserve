package kr.it.reserve.reservation.scheduler;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class LocalUnpaidExpiryConfigTest {
    private final ReservationExpiryProcessor expiry = mock(ReservationExpiryProcessor.class);
    private final DataSource source = mock(DataSource.class);

    private ApplicationContextRunner context(String... profiles) {
        return new ApplicationContextRunner().withUserConfiguration(LocalUnpaidExpiryConfig.class)
                .withInitializer(context -> context.getEnvironment().setActiveProfiles(profiles))
                .withBean(DataSource.class, () -> source).withBean(ReservationExpiryProcessor.class, () -> expiry);
    }

    private MockEnvironment local() {
        return new MockEnvironment().withProperty("server.address", "127.0.0.1")
                .withProperty("reserve.scheduling.enabled", "false")
                .withProperty("reserve.preview.unpaid-expiry-reservation-id", "41")
                .withProperty("reserve.preview.unpaid-expiry-minutes", "2");
    }

    private Connection connect(String url) throws SQLException {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metadata = mock(DatabaseMetaData.class);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getURL()).thenReturn(url);
        return connection;
    }

    @Test void neitherTheDefaultNorTheOldOptInStartsAWorker() {
        var localContext = context("local");
        localContext.run(context -> assertThat(context).hasNotFailed().doesNotHaveBean("localUnpaidExpiryExecutor"));
        localContext.withPropertyValues("reserve.preview.unpaid-expiry-enabled=true")
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean("localUnpaidExpiryExecutor"));
        verifyNoInteractions(source, expiry);
    }

    @ParameterizedTest
    @ValueSource(strings = {"prod", "blue", "green"})
    void productionProfilesCannotEnableTheWorker(String productionProfile) {
        context("local", productionProfile).withPropertyValues("reserve.preview.scoped-unpaid-expiry-enabled=true")
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean("localUnpaidExpiryExecutor"));
        verifyNoInteractions(source, expiry);
    }

    @Test void explicitlyEnabledLoopbackWorkerStartsAndClosesWithoutImmediatePgWork() throws Exception {
        Connection connection = connect("jdbc:mysql://127.0.0.1:3306/reserve?serverTimezone=Asia/Seoul");
        var captured = new AtomicReference<ScheduledExecutorService>();
        context("local").withPropertyValues("reserve.preview.scoped-unpaid-expiry-enabled=true",
                        "reserve.scheduling.enabled=false", "server.address=127.0.0.1",
                        "reserve.preview.unpaid-expiry-reservation-id=41", "reserve.preview.unpaid-expiry-minutes=15")
                .run(context -> {
                    assertThat(context).hasNotFailed().hasSingleBean(ScheduledExecutorService.class);
                    captured.set(context.getBean(ScheduledExecutorService.class));
                    assertThat(captured.get().isShutdown()).isFalse();
                    verifyNoInteractions(expiry);
                });
        assertThat(captured.get().isShutdown()).isTrue();
        verify(connection).close();
    }

    @ParameterizedTest
    @CsvSource({"reserve.scheduling.enabled,true", "server.address,0.0.0.0", "spring.datasource.hikari.read-only,true",
            "reserve.preview.unpaid-expiry-reservation-id,0", "reserve.preview.unpaid-expiry-reservation-id,-1",
            "reserve.preview.unpaid-expiry-minutes,0", "reserve.preview.unpaid-expiry-minutes,16"})
    void unsafeSettingsAreRejectedBeforeOpeningTheDatabase(String property, String value) {
        assertThatThrownBy(() -> new LocalUnpaidExpiryConfig().localUnpaidExpiryExecutor(expiry, source,
                local().withProperty(property, value)))
                .isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(source, expiry);
    }

    @Test void enablingTheWorkerWithoutItsTargetAndLimitFailsClosed() {
        var missingScope = new MockEnvironment().withProperty("server.address", "127.0.0.1")
                .withProperty("reserve.scheduling.enabled", "false");
        assertThatThrownBy(() -> new LocalUnpaidExpiryConfig().localUnpaidExpiryExecutor(expiry, source, missingScope))
                .isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(source, expiry);
    }

    @ParameterizedTest
    @CsvSource({"jdbc:mysql://remote.example.test:3306/reserve,false", "jdbc:mysql://localhost:3306/other,false",
            "jdbc:mysql://localhost:3306/reserve,true"})
    void rejectsAnUnexpectedDatabaseOrAReadOnlyConnection(String url, boolean readOnly) throws Exception {
        Connection connection = connect(url);
        when(connection.isReadOnly()).thenReturn(readOnly);
        assertThatThrownBy(() -> new LocalUnpaidExpiryConfig().localUnpaidExpiryExecutor(expiry, source,
                local()))
                .isInstanceOf(IllegalStateException.class);
        verify(connection).close();
        verifyNoInteractions(expiry);
    }

    @Test void delayedTicksOnlyInspectTheTargetBeforeTheDeadline() {
        var executor = mock(ScheduledExecutorService.class);
        var tick = ArgumentCaptor.forClass(Runnable.class);
        var timeout = ArgumentCaptor.forClass(Runnable.class);
        var nanoTime = new AtomicLong(700);
        LocalUnpaidExpiryConfig.scheduleOneReservation(executor, expiry, 41L, 1, nanoTime::get);
        verify(executor).scheduleWithFixedDelay(tick.capture(), eq(30L), eq(30L), eq(TimeUnit.SECONDS));
        verify(executor).schedule(timeout.capture(), eq(1L), eq(TimeUnit.MINUTES));
        when(expiry.expireIfDue(eq(41L), any(LocalDateTime.class))).thenReturn(ReservationExpiryProcessor.ExpiryResult.DEFERRED);
        nanoTime.addAndGet(TimeUnit.SECONDS.toNanos(30));
        tick.getValue().run();
        verify(expiry).expireIfDue(eq(41L), any(LocalDateTime.class));
        verify(executor, never()).shutdown();
        nanoTime.addAndGet(TimeUnit.SECONDS.toNanos(30));
        tick.getValue().run();
        verify(executor).shutdown();
        verifyNoMoreInteractions(expiry);
        timeout.getValue().run();
        verify(executor, times(2)).shutdown();
    }

    @ParameterizedTest
    @EnumSource(value = ReservationExpiryProcessor.ExpiryResult.class, names = {"CANCELLED", "PAYMENT_RECOVERED"})
    void resolvedTargetsStopBeforeTheDeadline(ReservationExpiryProcessor.ExpiryResult result) {
        var executor = mock(ScheduledExecutorService.class);
        var tick = ArgumentCaptor.forClass(Runnable.class);
        when(expiry.expireIfDue(eq(41L), any(LocalDateTime.class))).thenReturn(result);
        LocalUnpaidExpiryConfig.scheduleOneReservation(executor, expiry, 41L, 2, () -> 0L);
        verify(executor).scheduleWithFixedDelay(tick.capture(), eq(30L), eq(30L), eq(TimeUnit.SECONDS));
        tick.getValue().run();
        verify(executor).shutdown();
    }
}
