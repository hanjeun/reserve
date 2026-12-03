package kr.it.reserve.payment.service;

import kr.it.reserve.config.SiteUrls;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;

class ReservationReceiptConcurrencyTest {
    @Test
    void concurrentGenerationIsBoundedAndFailedDocumentsReleaseTheSlot() throws Exception {
        var documents = new ReservationReceiptDocuments(Optional.empty(), Optional.empty(), mock(SiteUrls.class));
        var receipt = mock(ReservationPaymentReceipt.class);
        var entered = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        try (var executor = Executors.newSingleThreadExecutor()) {
            var first = executor.submit(() -> {
                try (var pdf = mockStatic(ReservationReceiptPdf.class)) {
                    pdf.when(() -> ReservationReceiptPdf.render(receipt)).thenAnswer(call -> {
                        entered.countDown();
                        if (!finish.await(5, TimeUnit.SECONDS)) throw new IOException("synthetic timeout");
                        throw new IOException("synthetic failure");
                    });
                    assertThatThrownBy(() -> documents.download(receipt)).isInstanceOf(IOException.class);
                }
            });
            try {
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> documents.download(receipt)).isInstanceOfSatisfying(ResourceLimitException.class,
                        issue -> {
                            assertThat(issue.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                            assertThat(issue.retryAfterSeconds()).isEqualTo(2);
                        });
            } finally {
                finish.countDown();
            }
            first.get(5, TimeUnit.SECONDS);
        }
        try (var pdf = mockStatic(ReservationReceiptPdf.class)) {
            pdf.when(() -> ReservationReceiptPdf.render(receipt)).thenReturn(new byte[] { 1 });
            assertThat(documents.download(receipt)).containsExactly(1);
        }
    }
}
