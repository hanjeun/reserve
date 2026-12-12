package kr.it.reserve.payment.service;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.EncodeHintType;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.encoder.QRCode;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Map;

final class ReceiptVerificationQr {
    private static final int SIZE = 256;

    private ReceiptVerificationQr() {}

    static byte[] png(String url) throws IOException, WriterException {
        var writer = new QRCodeWriter();
        var preferred = writer.encode(url, BarcodeFormat.QR_CODE, SIZE, SIZE);
        var image = readableImage(preferred, url);
        // 특정 무늬에서 위치 탐지가 실패하면 문서번호와 주소는 그대로 두고 마스크만 바꾼다.
        for (int mask = 0; image == null && mask < QRCode.NUM_MASK_PATTERNS; mask++) {
            var bits = writer.encode(url, BarcodeFormat.QR_CODE, SIZE, SIZE, Map.of(EncodeHintType.QR_MASK_PATTERN, mask));
            if (!bits.equals(preferred)) image = readableImage(bits, url);
        }
        if (image == null) throw new IOException("Receipt QR could not be verified");
        try (var png = new ByteArrayOutputStream()) {
            if (!ImageIO.write(image, "png", png)) throw new IOException("Receipt QR PNG writer unavailable");
            return png.toByteArray();
        }
    }

    private static BufferedImage readableImage(BitMatrix bits, String url) {
        int width = bits.getWidth();
        int height = bits.getHeight();
        int[] pixels = new int[width * height];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) pixels[y * width + x] = bits.get(x, y) ? 0xff000000 : 0xffffffff;
        }
        var source = new RGBLuminanceSource(width, height, pixels);
        try {
            var decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)));
            if (!url.equals(decoded.getText())) return null;
        } catch (ReaderException unreadable) {
            return null;
        }
        var image = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_BINARY);
        image.setRGB(0, 0, width, height, pixels, 0, width);
        return image;
    }
}
