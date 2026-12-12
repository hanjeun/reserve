package kr.it.reserve.file.util;

import kr.it.reserve.file.util.ImageFileValidator.ValidatedImage;

public record StoreCoverVariants(byte[] compact, byte[] card) {
    public static final int COMPACT_SIDE = 512;
    public static final int CARD_SIDE = 768;
    private static final int COMPACT_SHORT_SIDE = 192;
    private static final int MIN_ORIGINAL_SIDE = 256;
    private static final int MIN_ORIGINAL_BYTES = 48 * 1024;

    public static StoreCoverVariants from(ValidatedImage image) {
        int longestSide = Math.max(image.width(), image.height());
        if (image.bytes().length <= MIN_ORIGINAL_BYTES || longestSide <= MIN_ORIGINAL_SIDE) return null;
        if (!".jpg".equals(image.extension()) && !".png".equals(image.extension())) return null;

        int shortestSide = Math.min(image.width(), image.height());
        int compactMaxSide = Math.min(COMPACT_SIDE, (int) Math.ceil(COMPACT_SHORT_SIDE * (double) longestSide / shortestSide));
        return ImageFileValidator.withProcessingSlot(() -> {
            int orientation = JpegOrientation.read(image.bytes());
            byte[] compact = ImageThumbnail.create(image.bytes(), orientation, compactMaxSide);
            byte[] card = ImageThumbnail.create(image.bytes(), orientation, CARD_SIDE);
            // 이미 충분히 작은 파일에 크기별 객체와 요청을 늘리지 않는다.
            return compact.length + card.length < image.bytes().length ? new StoreCoverVariants(compact, card) : null;
        });
    }

    public static String contentType(byte[] bytes) {
        // ImageThumbnail의 출력 형식은 JPEG 또는 PNG다.
        return bytes[0] == (byte) 0xff ? "image/jpeg" : "image/png";
    }
}
