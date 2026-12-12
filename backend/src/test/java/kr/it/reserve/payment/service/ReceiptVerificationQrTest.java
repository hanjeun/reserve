package kr.it.reserve.payment.service;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class ReceiptVerificationQrTest {
    private static final String PATH = "/api/v1/payment/receipt/verify/";

    @ParameterizedTest
    @ValueSource(strings = {
            "57bf79a4-06aa-48d0-b75d-10b60f49ce45",
            "c47c7fdf-f8c5-4e61-8b32-aa9ea672bcc6",
            "09ff5712-f6c0-4c90-9fb0-5c38d8b24574",
            "a879a1e5-ad17-409d-a863-8089319d177d"
    })
    void readsTheExactIssuanceUrlWhenTheDefaultMaskConfusesTheDetector(String id) throws Exception {
        String url = "https://reserve.it.kr" + PATH + id;
        var image = ImageIO.read(new ByteArrayInputStream(ReceiptVerificationQr.png(url)));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(256);
        assertThat(decode(image)).isEqualTo(url);
    }

    @Test
    void readsTheQrFromTheEntireA5PageAt200Dpi() throws Exception {
        var id = UUID.fromString("0ab33b46-03d0-4391-b19b-e6dc6533f150");
        var issuedAt = LocalDateTime.of(2026, 12, 12, 18, 30);
        var receipt = new ReservationPaymentReceipt("SAMPLE-ONLY-001", "R-SAMPLE-001", "예시 스튜디오 (합성 데이터)",
                issuedAt.toLocalDate().plusDays(8), LocalTime.of(14, 30), issuedAt, PaymentStatus.PAID,
                10_000, 0, "PaymentMethodCard", "TEST");
        String url = "http://localhost:5173" + PATH + id;
        byte[] pdf = ReservationReceiptPdf.render(receipt, id, issuedAt, ReceiptVerificationQr.png(url));
        try (var document = Loader.loadPDF(pdf)) {
            assertThat(document.getNumberOfPages()).isEqualTo(1);
            var page = new PDFRenderer(document).renderImageWithDPI(0, 200);
            assertThat(decode(page)).isEqualTo(url);
        }
    }

    private static String decode(BufferedImage image) throws ReaderException {
        int width = image.getWidth();
        int height = image.getHeight();
        var source = new RGBLuminanceSource(width, height, image.getRGB(0, 0, width, height, null, 0, width));
        return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
    }

    @Test
    void keepsThePreferredMaskWhenItIsReadable() throws Exception {
        String url = "http://localhost:5173" + PATH + "fab1dbd7-3523-44de-b4f0-699a058633a8";
        var preferred = new QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 256, 256);
        var image = ImageIO.read(new ByteArrayInputStream(ReceiptVerificationQr.png(url)));
        int[] expected = new int[256 * 256];
        for (int y = 0; y < 256; y++) {
            for (int x = 0; x < 256; x++) expected[y * 256 + x] = preferred.get(x, y) ? 0xff000000 : 0xffffffff;
        }
        assertThat(image.getRGB(0, 0, 256, 256, null, 0, 256)).isEqualTo(expected);
    }
}
