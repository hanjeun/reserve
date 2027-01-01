package kr.it.reserve.file.util;

import kr.it.reserve.global.error.FileException;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.zip.CRC32;

/** 압축된 픽셀·색상·프레임은 유지하고 EXIF는 방향 하나만 새로 작성해요. */
final class PublicImageMetadata {
    private static final Set<String> PNG = Set.of("IHDR", "PLTE", "IDAT", "IEND", "tRNS", "bKGD",
            "gAMA", "cHRM", "iCCP", "sRGB", "sBIT", "cICP", "mDCV", "cLLI", "acTL", "fcTL", "fdAT");
    private static final Set<String> WEBP = Set.of("VP8 ", "VP8L", "ALPH", "ICCP", "ANIM");

    private PublicImageMetadata() {}

    static FileException unsafe() {
        return FileException.invalid("사진의 위치 정보를 안전하게 제거할 수 없어요. 위치 정보를 끄고 사진을 다시 저장한 뒤 올려주세요.");
    }

    private static boolean starts(byte[] source, int start, int end, String prefix) {
        if (end - start < prefix.length()) return false;
        for (int i = 0; i < prefix.length(); i++) {
            if ((source[start + i] & 255) != prefix.charAt(i)) return false;
        }
        return true;
    }

    private static byte[] orientation(byte[] bytes, int start, int end) {
        if (starts(bytes, start, end, "Exif\0\0")) start += 6;
        int value = JpegOrientation.tiff(bytes, start, end);
        if (value < 0) throw unsafe();
        if (value <= 1) return new byte[0];
        return ByteBuffer.allocate(26).putShort((short) 0x4d4d).putShort((short) 42).putInt(8)
                .putShort((short) 1).putShort((short) 0x112).putShort((short) 3).putInt(1)
                .putShort((short) value).putShort((short) 0).putInt(0).array();
    }

    static byte[] jpeg(byte[] bytes, ByteArrayOutputStream out) {
        out.write(bytes, 0, 2);
        boolean exif = false;
        boolean scanned = false;
        int pos = 2;
        while (pos < bytes.length) {
            if ((bytes[pos++] & 255) != 255) throw unsafe();
            while (pos < bytes.length && (bytes[pos] & 255) == 255) pos++;
            if (pos == bytes.length) throw unsafe();
            int marker = bytes[pos++] & 255;
            if (marker == 0xd9) {
                out.write(255);
                out.write(marker);
                return out.toByteArray();
            }
            if (marker < 0xc0 || marker >= 0xd0 && marker <= 0xd8 || pos + 2 > bytes.length) throw unsafe();
            int length = (bytes[pos] & 255) * 256 + (bytes[pos + 1] & 255);
            int data = pos + 2;
            int end = pos + length;
            if (length < 2 || end > bytes.length) throw unsafe();
            if (marker == 0xe1 && starts(bytes, data, end, "Exif\0\0")) {
                if (exif || scanned) throw unsafe();
                exif = true;
                byte[] tag = orientation(bytes, data, end);
                if (tag.length > 0) {
                    out.writeBytes(new byte[]{(byte) 255, (byte) 0xe1, 0, (byte) (8 + tag.length)});
                    out.writeBytes("Exif\0\0".getBytes(StandardCharsets.US_ASCII));
                    out.writeBytes(tag);
                }
            } else if (marker == 0xe0 && length >= 16 && starts(bytes, data, end, "JFIF\0")) {
                // JFIF 썸네일은 별도 이미지가 남지 않도록 제외해요.
                out.writeBytes(new byte[]{(byte) 255, (byte) 0xe0, 0, 16});
                out.write(bytes, data, 12);
                out.write(0);
                out.write(0);
            } else if (marker < 0xe0 || marker == 0xe2 && starts(bytes, data, end, "ICC_PROFILE\0")
                    || marker == 0xee && length == 14 && starts(bytes, data, end, "Adobe")) {
                out.write(255);
                out.write(marker);
                out.write(bytes, pos, length);
            }
            pos = end;
            if (marker == 0xda) {
                // 프로그레시브 JPEG는 스캔 사이에도 메타데이터가 올 수 있어요.
                scanned = true;
                pos = nextJpegMarker(bytes, pos);
                out.write(bytes, end, pos - end);
            }
        }
        throw unsafe();
    }

    private static int nextJpegMarker(byte[] bytes, int pos) {
        while (pos + 1 < bytes.length) {
            if ((bytes[pos++] & 255) != 255) continue;
            int next = bytes[pos] & 255;
            if (next != 0 && (next < 0xd0 || next > 0xd7)) return pos - 1;
            pos++;
        }
        throw unsafe();
    }

    static int displayOrientation(ImageFileValidator.ValidatedImage image) {
        byte[] bytes = image.bytes();
        if (!".png".equals(image.extension())) return JpegOrientation.read(bytes);
        ByteBuffer input = ByteBuffer.wrap(bytes);
        for (int pos = 8; pos + 12 <= bytes.length;) {
            int size = input.getInt(pos);
            if (size < 0 || size > bytes.length - pos - 12) throw unsafe();
            if (starts(bytes, pos + 4, pos + 8, "IDAT")) break;
            if (starts(bytes, pos + 4, pos + 8, "eXIf")) {
                int value = JpegOrientation.tiff(bytes, pos + 8, pos + 8 + size);
                if (value < 0) throw unsafe();
                return Math.max(1, value);
            }
            pos += size + 12;
        }
        return 1;
    }

    static byte[] png(byte[] bytes, ByteArrayOutputStream out) {
        ByteBuffer input = ByteBuffer.wrap(bytes);
        out.write(bytes, 0, 8);
        boolean exif = false;
        boolean pixels = false;
        for (int pos = 8; pos + 12 <= bytes.length;) {
            int size = input.getInt(pos);
            if (size < 0 || size > bytes.length - pos - 12) throw unsafe();
            String type = new String(bytes, pos + 4, 4, StandardCharsets.US_ASCII);
            if ("eXIf".equals(type)) {
                if (exif || pixels) throw unsafe();
                CRC32 crc = new CRC32();
                crc.update(bytes, pos + 4, 4 + size);
                if ((int) crc.getValue() != input.getInt(pos + 8 + size)) throw unsafe();
                exif = true;
                byte[] tag = orientation(bytes, pos + 8, pos + 8 + size);
                if (tag.length > 0) {
                    crc.reset();
                    crc.update(bytes, pos + 4, 4);
                    crc.update(tag);
                    out.writeBytes(ByteBuffer.allocate(tag.length + 12).putInt(tag.length)
                            .put(bytes, pos + 4, 4).put(tag).putInt((int) crc.getValue()).array());
                }
            } else if (PNG.contains(type)) {
                if ("IDAT".equals(type)) pixels = true;
                if ("IEND".equals(type) && (size != 0 || !pixels)) throw unsafe();
                out.write(bytes, pos, size + 12);
                if ("IEND".equals(type)) return out.toByteArray();
            } else if ((bytes[pos + 4] & 0x20) == 0) {
                throw unsafe();
            }
            pos += size + 12;
        }
        throw unsafe();
    }

    static byte[] webp(byte[] bytes, ByteArrayOutputStream out) {
        ByteBuffer input = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        out.write(bytes, 0, 12);
        int flags = -1;
        boolean exif = false;
        boolean rotated = false;
        for (int pos = 12; pos < bytes.length;) {
            int end = webpEnd(input, pos, bytes.length);
            String type = new String(bytes, pos, 4, StandardCharsets.US_ASCII);
            if ("VP8X".equals(type)) {
                if (flags >= 0 || input.getInt(pos + 4) != 10) throw unsafe();
                flags = out.size() + 8;
                out.write(bytes, pos, end - pos);
            } else if ("EXIF".equals(type)) {
                if (exif) throw unsafe();
                exif = true;
                byte[] tag = orientation(bytes, pos + 8, pos + 8 + input.getInt(pos + 4));
                if (tag.length > 0) {
                    if (flags < 0) throw unsafe();
                    rotated = true;
                    out.write(bytes, pos, 4);
                    out.writeBytes(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(tag.length).array());
                    out.writeBytes(tag);
                }
            } else if ("ANMF".equals(type)) {
                validateFrame(input, pos + 8, pos + 8 + input.getInt(pos + 4));
                out.write(bytes, pos, end - pos);
            } else if (WEBP.contains(type)) {
                if ("ANIM".equals(type) && input.getInt(pos + 4) != 6) throw unsafe();
                out.write(bytes, pos, end - pos);
            }
            pos = end;
        }
        byte[] clean = out.toByteArray();
        ByteBuffer.wrap(clean).order(ByteOrder.LITTLE_ENDIAN).putInt(4, clean.length - 8);
        if (flags >= 0) clean[flags] = (byte) ((clean[flags] & ~0x0c) | (rotated ? 0x08 : 0));
        return clean;
    }

    private static int webpEnd(ByteBuffer input, int pos, int limit) {
        if (pos + 8 > limit) throw unsafe();
        int size = input.getInt(pos + 4);
        if (size < 0 || size > limit - pos - 8) throw unsafe();
        int end = pos + 8 + size + (size & 1);
        if (end > limit) throw unsafe();
        return end;
    }

    private static void validateFrame(ByteBuffer input, int pos, int limit) {
        pos += 16;
        if (pos >= limit) throw unsafe();
        while (pos < limit) {
            int end = webpEnd(input, pos, limit);
            String part = new String(input.array(), pos, 4, StandardCharsets.US_ASCII);
            if (!"ALPH".equals(part) && !"VP8 ".equals(part) && !"VP8L".equals(part)) throw unsafe();
            pos = end;
        }
    }

    static boolean keepGifExtension(byte[] bytes, int start, int end) {
        int label = bytes[start + 1] & 255;
        if (label == 0xf9 && end - start == 8 && bytes[start + 2] == 4) return true;
        if (label == 0xfe) return false;
        if (label != 0xff) throw unsafe();
        boolean loop = starts(bytes, start + 3, end, "NETSCAPE2.0") || starts(bytes, start + 3, end, "ANIMEXTS1.0");
        if (loop && (end - start != 19 || bytes[start + 2] != 11 || bytes[start + 14] != 3 || bytes[start + 15] != 1)) {
            throw unsafe();
        }
        return loop;
    }
}
