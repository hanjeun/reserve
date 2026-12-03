package kr.it.reserve.payment.service;

import com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder.FontStyle;
import com.openhtmltopdf.outputdevice.helper.ExternalResourceControlPriority;
import com.openhtmltopdf.pdfboxout.PdfRendererBuilder;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import org.springframework.web.util.HtmlUtils;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.text.NumberFormat;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

public final class ReservationReceiptPdf {
    private static final String TEMPLATE = "/payment/receipt/reservation-receipt.xhtml";
    private static final String PRINT_STYLES = "/payment/receipt/reservation-receipt.css";
    private static final String FONT_ROOT = "/payment/fonts/";
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm", Locale.KOREA);
    private static final Pattern NON_PRINTING = Pattern.compile("[\\p{Cc}\\p{Cf}\\p{Cs}\\x{FFFE}\\x{FFFF}]");

    private ReservationReceiptPdf() {}

    public static byte[] render(ReservationPaymentReceipt receipt) throws IOException {
        return render(receipt, null, null, null);
    }

    static byte[] render(ReservationPaymentReceipt receipt, UUID issueId, LocalDateTime issuedAt, byte[] verificationQr)
            throws IOException {
        String totals = row("결제 상태", statusLabel(receipt.status()));
        if (receipt.status() != PaymentStatus.PAID) {
            totals += row("확정 환불액", won(receipt.refundedAmount()));
        }

        String payment = row("결제 확인 일시", receipt.paidAt().format(DATE_TIME))
                + row("결제 수단", paymentMethod(receipt.payMethod()))
                + row("주문번호", receipt.merchantUid());
        String reservationDate = receipt.reservationDate() != null && receipt.reservationTime() != null
                ? kst(LocalDateTime.of(receipt.reservationDate(), receipt.reservationTime())) : null;
        String booking = row("가게", receipt.storeName()) + row("예약번호", receipt.reservationCode())
                + row("예약 일시", reservationDate);

        String qr = verificationQr == null ? null : pngDataUri(verificationQr);
        String verification = qr == null ? "" : """
                <table class="verification" role="presentation"><tr><td>
                  <p class="issuer-name">발급 내역 확인</p>
                  <p>문서번호 %s</p>
                  <p>발급 일시 %s</p>
                  <p>QR을 스캔해 발급 당시 결제 내역을 확인할 수 있어요.</p>
                </td><td class="qr"><img src="%s" alt="발급 내역 확인 QR" /></td></tr></table>
                """.formatted(issueId, kst(issuedAt), qr);
        String channel = channelLabel(receipt.channelType());
        String environment = channel.isEmpty() ? "" : "<p class=\"payment-environment\">" + channel + "</p>";
        String html = readText(TEMPLATE).formatted(readText(PRINT_STYLES), environment,
                won(receipt.amount()), totals + payment, booking, verification);
        try (var output = new ByteArrayOutputStream()) {
            var builder = new PdfRendererBuilder();
            builder.withHtmlContent(html, null);
            // 발급 내역 확인용으로 생성한 QR 이미지만 허용한다.
            builder.useExternalResourceAccessControl((uri, type) -> qr != null && qr.equals(uri),
                    ExternalResourceControlPriority.RUN_BEFORE_RESOLVING_URI);
            builder.useExternalResourceAccessControl((uri, type) -> qr != null && qr.equals(uri),
                    ExternalResourceControlPriority.RUN_AFTER_RESOLVING_URI);
            builder.useFont(() -> ReservationReceiptPdf.class.getResourceAsStream(FONT_ROOT + "Pretendard-Regular.ttf"),
                    "Pretendard", 400, FontStyle.NORMAL, true);
            builder.useFont(() -> ReservationReceiptPdf.class.getResourceAsStream(FONT_ROOT + "Pretendard-SemiBold.ttf"),
                    "Pretendard", 600, FontStyle.NORMAL, true);
            builder.useFont(() -> ReservationReceiptPdf.class.getResourceAsStream(FONT_ROOT + "Pretendard-Bold.ttf"),
                    "Pretendard", 700, FontStyle.NORMAL, true);
            builder.useFont(() -> ReservationReceiptPdf.class.getResourceAsStream(FONT_ROOT + "Pretendard-ExtraBold.ttf"),
                    "Pretendard", 800, FontStyle.NORMAL, true);
            builder.toStream(output);
            builder.run();
            return output.toByteArray();
        }
    }

    private static String row(String label, String value) {
        if (value == null) return "";
        String readable = NON_PRINTING.matcher(Normalizer.normalize(value, Normalizer.Form.NFC)).replaceAll(" ").strip();
        if (readable.isEmpty()) return "";
        return "<tr><th scope=\"row\">" + HtmlUtils.htmlEscape(label, "UTF-8") + "</th><td>"
                + HtmlUtils.htmlEscape(readable, "UTF-8") + "</td></tr>";
    }

    private static String readText(String path) throws IOException {
        return new String(read(path), StandardCharsets.UTF_8);
    }

    private static byte[] read(String path) throws IOException {
        try (var stream = ReservationReceiptPdf.class.getResourceAsStream(path)) {
            if (stream == null) throw new IOException("Missing receipt resource: " + path);
            return stream.readAllBytes();
        }
    }

    private static String pngDataUri(byte[] png) {
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
    }

    static String kst(LocalDateTime timestamp) {
        return timestamp.format(DATE_TIME) + " (KST)";
    }

    static String channelLabel(String value) {
        return switch (Objects.toString(value, "")) {
            case "LIVE" -> "";
            case "TEST" -> "테스트 결제";
            default -> "결제 환경 미확인";
        };
    }

    static String statusLabel(PaymentStatus status) {
        return switch (status) {
            case PAID -> "결제 확인";
            case REFUNDED -> "환불 완료";
            case PARTIAL_REFUNDED -> "부분 환불 완료";
            case REFUND_PENDING -> "환불 확인 중";
            default -> throw new IllegalArgumentException("Unsupported receipt payment status");
        };
    }

    static String won(int amount) {
        return NumberFormat.getIntegerInstance(Locale.KOREA).format(amount) + "원";
    }

    private static String paymentMethod(String value) {
        return switch (Objects.toString(value, "")) {
            case "PaymentMethodCard", "Card", "card" -> "카드결제";
            case "PaymentMethodEasyPay", "EasyPay" -> "간편결제";
            case "PaymentMethodTransfer", "Transfer", "trans" -> "계좌이체";
            case "PaymentMethodVirtualAccount", "VirtualAccount", "vbank" -> "가상계좌";
            case "PaymentMethodMobile", "Mobile", "phone" -> "휴대폰 결제";
            case "KakaoPay", "KAKAOPAY", "kakaopay" -> "카카오페이";
            case "NaverPay", "NAVERPAY", "naverpay" -> "네이버페이";
            case "TossPay", "TOSSPAY", "tosspay" -> "토스페이";
            case "SAMSUNGPAY" -> "삼성페이";
            case "APPLEPAY" -> "Apple Pay";
            default -> null;
        };
    }
}
