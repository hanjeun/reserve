package kr.it.reserve.payment.service;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.WriterException;
import com.google.zxing.qrcode.QRCodeWriter;
import kr.it.reserve.config.ApiPaths;
import kr.it.reserve.config.SiteUrls;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Semaphore;

@Slf4j
@Service
public class ReservationReceiptDocuments {
    private final Semaphore rendering = new Semaphore(1);
    private final ReceiptPadesSigner signer;
    private final ReceiptIssueLedger ledger;
    private final String verificationBase;

    public ReservationReceiptDocuments(Optional<ReceiptPadesSigner> signer, Optional<ReceiptIssueLedger> ledger, SiteUrls urls) {
        this.signer = signer.orElse(null);
        this.ledger = ledger.orElse(null);
        if (this.signer != null && this.ledger == null) {
            throw new IllegalStateException("Receipt signing requires the verification ledger");
        }
        this.verificationBase = urls.getReceiptVerificationOrigin() + ApiPaths.V1_PREFIX
                + ApiPaths.RESERVATION_RECEIPT_VERIFICATION.substring(ApiPaths.LEGACY_PREFIX.length()) + "/";
    }

    public byte[] download(ReservationPaymentReceipt receipt) throws IOException {
        // 한글 글꼴 처리와 서명 버퍼가 인스턴스 안에서 겹치지 않게 해요.
        if (!rendering.tryAcquire()) throw ResourceLimitException.exceeded("예약 확인서 발급", 2_000);
        try {
            return render(receipt);
        } finally {
            rendering.release();
        }
    }

    private byte[] render(ReservationPaymentReceipt receipt) throws IOException {
        if (signer == null) return ReservationReceiptPdf.render(receipt);
        var id = UUID.randomUUID();
        var issuedAt = ServiceTime.now().withNano(0);
        try {
            byte[] pdf = signer.sign(ReservationReceiptPdf.render(receipt, id, issuedAt, qrPng(verificationBase + id)));
            ledger.record(id, issuedAt, receipt);
            return pdf;
        } catch (IOException | WriterException | DataAccessException e) {
            log.warn("Signed reservation receipt could not be issued: {}", e.getClass().getSimpleName());
            throw new PaymentException("서명된 확인서를 발급하지 못했어요. 잠시 후 다시 시도해주세요.", HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    public Optional<Verification> verify(UUID id) {
        if (ledger == null) return Optional.empty();
        return ledger.find(id).map(issue -> new Verification(issue.id(), ReservationReceiptPdf.kst(issue.issuedAt()),
                ReservationReceiptPdf.statusLabel(issue.status()), ReservationReceiptPdf.won(issue.amount()),
                issue.status() == PaymentStatus.PAID ? null : ReservationReceiptPdf.won(issue.refundedAmount()),
                ReservationReceiptPdf.channelLabel(issue.channel())));
    }

    public record Verification(UUID id, String issuedAt, String status, String amount, String refundedAmount, String channel) {}

    private static byte[] qrPng(String url) throws IOException, WriterException {
        var bits = new QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, 256, 256);
        var image = new BufferedImage(bits.getWidth(), bits.getHeight(), BufferedImage.TYPE_BYTE_BINARY);
        for (int y = 0; y < bits.getHeight(); y++) {
            for (int x = 0; x < bits.getWidth(); x++) image.setRGB(x, y, bits.get(x, y) ? 0xff000000 : 0xffffffff);
        }
        try (var png = new ByteArrayOutputStream()) {
            if (!ImageIO.write(image, "png", png)) throw new IOException("Receipt QR PNG writer unavailable");
            return png.toByteArray();
        }
    }
}
