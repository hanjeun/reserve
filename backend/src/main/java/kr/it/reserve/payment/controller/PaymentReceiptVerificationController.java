package kr.it.reserve.payment.controller;

import jakarta.servlet.http.HttpServletRequest;
import kr.it.reserve.config.ApiPaths;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.payment.service.ReservationReceiptDocuments;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.HtmlUtils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@ConditionalOnProperty(name = "reserve.receipt-verification.enabled", havingValue = "true")
public class PaymentReceiptVerificationController {
    private static final MediaType HTML = new MediaType("text", "html", StandardCharsets.UTF_8);
    private static final String STYLE = """
            :root { color-scheme:light dark; font:100%/1.55 system-ui, sans-serif; }
            body { margin:0; } main { max-width:36rem; margin:3rem auto; padding:0 1.25rem; }
            h1 { margin:.3rem 0 .75rem; font-size:1.65rem; } .brand { font-weight:700; }
            table { width:100%; border-collapse:collapse; table-layout:fixed; }
            th,td { padding:.65rem; text-align:left; vertical-align:top; overflow-wrap:anywhere;
                    border-bottom:1px solid color-mix(in srgb, CanvasText 15%, transparent); }
            th { width:8rem; } thead { background:color-mix(in srgb, CanvasText 7%, Canvas); }
            """;
    private static final String POLICY = "default-src 'none'; style-src 'sha256-" + styleHash()
            + "'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private static final String PAGE = """
            <!doctype html><html lang="ko"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>발급 내역 확인 | RESERVE</title>
            <style>%s</style></head><body><main><span class="brand">RESERVE</span>
            <h1>발급 내역 확인</h1>%s</main></body></html>
            """;
    private final ReservationReceiptDocuments documents;
    private final RateLimiter limiter;

    @GetMapping(value = ApiPaths.RESERVATION_RECEIPT_VERIFICATION + PublicId.SEGMENT,
            produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> verify(@PathVariable("publicId") UUID id, HttpServletRequest request) {
        if (!limiter.tryConsume(IpExtractor.extract(request), RateLimiter.Policy.PAYMENT_RECEIPT_VERIFY)) {
            return page(HttpStatus.TOO_MANY_REQUESTS).header("Retry-After", "60")
                    .body(PAGE.formatted(STYLE, "<p>조회 요청이 많아요. 잠시 후 다시 확인해주세요.</p>"));
        }
        return documents.verify(id).map(issue -> {
            String rows = row("문서번호", issue.id().toString()) + row("발급 일시", issue.issuedAt())
                    + row("결제 금액", issue.amount()) + row("결제 상태", issue.status());
            if (issue.refundedAmount() != null) rows += row("확정 환불액", issue.refundedAmount());
            if (!issue.channel().isEmpty()) rows += row("결제 환경", issue.channel());
            return page(HttpStatus.OK).body(PAGE.formatted(STYLE, """
                    <p>발급 당시 기록이에요. 확인서에 적힌 문서번호와 결제 내역을 대조해주세요.</p>
                    <table><thead><tr><th scope="col">항목</th><th scope="col">발급 기록</th></tr></thead>
                    <tbody>%s</tbody></table>
                    """.formatted(rows)));
        }).orElseGet(() -> page(HttpStatus.NOT_FOUND).body(PAGE.formatted(STYLE, "<p>이 문서의 발급 내역을 찾지 못했어요.</p>")));
    }

    private static String row(String label, String value) {
        return "<tr><th scope=\"row\">" + label + "</th><td>" + HtmlUtils.htmlEscape(value, "UTF-8") + "</td></tr>";
    }

    private static ResponseEntity.BodyBuilder page(HttpStatus status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).contentType(HTML)
                .header("Referrer-Policy", "no-referrer").header("X-Robots-Tag", "noindex, nofollow")
                .header("Content-Security-Policy", POLICY);
    }

    private static String styleHash() {
        try {
            return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(STYLE.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }
}
