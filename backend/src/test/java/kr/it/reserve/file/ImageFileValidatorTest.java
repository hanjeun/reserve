package kr.it.reserve.file;

import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.JpegOrientation;
import kr.it.reserve.file.util.StoreCoverVariants;
import kr.it.reserve.global.error.FileException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ImageFileValidatorTest {

    // 위치 필드의 모양만 사용하고 실제 좌표는 넣지 않아요.
    private static final byte[] PRIVATE = "GPS-PRIVATE".getBytes(StandardCharsets.US_ASCII);

    static MockMultipartFile photoWithMetadata(int direction) throws Exception {
        var pixels = new BufferedImage(12, 7, BufferedImage.TYPE_INT_RGB);
        pixels.setRGB(2, 2, 0xff3300);
        var raw = new ByteArrayOutputStream();
        ImageIO.write(pixels, "jpeg", raw);
        byte[] jpeg = raw.toByteArray();
        byte[] tag = tiff(direction);
        var out = new ByteArrayOutputStream();
        out.write(jpeg, 0, 2);
        out.writeBytes(new byte[]{-1, -31, 0, (byte) (tag.length + 8)});
        out.writeBytes("Exif\0\0".getBytes(StandardCharsets.US_ASCII));
        out.writeBytes(tag);
        out.writeBytes(new byte[]{-1, -31, 0, (byte) (PRIVATE.length + 2)});
        out.writeBytes(PRIVATE);
        out.write(jpeg, 2, jpeg.length - 4);
        out.writeBytes(new byte[]{-1, -2, 0, (byte) (PRIVATE.length + 2)});
        out.writeBytes(PRIVATE);
        out.writeBytes(new byte[]{-1, -39});
        return new MockMultipartFile("image", "test.jpg", "image/jpeg", out.toByteArray());
    }

    private static byte[] tiff(int direction) {
        return ByteBuffer.allocate(38 + PRIVATE.length).putShort((short) 0x4d4d).putShort((short) 42)
                .putInt(8).putShort((short) 2).putShort((short) 0x112).putShort((short) 3)
                .putInt(1).putShort((short) direction).putShort((short) 0)
                .putShort((short) 0x8825).putShort((short) 4).putInt(1).putInt(38).putInt(0)
                .put(PRIVATE).array();
    }

    @ParameterizedTest
    @ValueSource(ints = {1, 2, 3, 4, 5, 6, 7, 8})
    void jpegRetainsVisiblePixelsAndOnlyTheDisplayOrientation(int direction) throws Exception {
        var file = photoWithMetadata(direction);
        var clean = ImageFileValidator.inspectPublic(file);
        assertThat(JpegOrientation.read(clean.bytes())).isEqualTo(direction);
        assertThat(new String(clean.bytes(), StandardCharsets.ISO_8859_1)).doesNotContain("GPS-PRIVATE");
        var markers = ByteBuffer.wrap(clean.bytes());
        if (direction == 1) {
            assertThat(markers.getShort(2)).isNotEqualTo((short) 0xffe1);
        } else {
            assertThat(markers.getShort(4)).isEqualTo((short) 34);
            assertThat(markers.getShort(20)).isEqualTo((short) 1);
            assertThat(markers.getInt(34)).isZero();
        }
        var source = ImageIO.read(file.getInputStream());
        var output = ImageIO.read(new ByteArrayInputStream(clean.bytes()));
        assertThat(output.getRGB(0, 0, 12, 7, null, 0, 12)).isEqualTo(source.getRGB(0, 0, 12, 7, null, 0, 12));
        assertThat(ImageFileValidator.inspectPublic(new MockMultipartFile("image", "clean.jpg", "image/jpeg", clean.bytes())))
                .isEqualTo(clean);
    }

    @Test void pngRemovesLocationTextAndRewritesOnlyTheOrientationWithANewChecksum() throws Exception {
        byte[] image = png("test.png", "image/png", 12, 7).getBytes();
        var out = new ByteArrayOutputStream();
        out.write(image, 0, 33);
        out.writeBytes(pngChunk("eXIf", tiff(6)));
        out.writeBytes(pngChunk("tEXt", "Location\0GPS-PRIVATE".getBytes(StandardCharsets.US_ASCII)));
        out.write(image, 33, image.length - 33);
        byte[] clean = ImageFileValidator.inspectPublic(new MockMultipartFile("image", "test.png", "image/png", out.toByteArray())).bytes();
        byte[] orientation = ByteBuffer.allocate(26).put(tiff(6), 0, 22).putInt(0).putShort(8, (short) 1).array();
        assertThat(new String(clean, StandardCharsets.ISO_8859_1)).doesNotContain("GPS-PRIVATE");
        assertThat(clean).containsSequence(pngChunk("eXIf", orientation));
        assertThat(ImageIO.read(new ByteArrayInputStream(clean)).getWidth()).isEqualTo(12);
        byte[] broken = out.toByteArray();
        broken[33 + 8 + tiff(6).length] ^= 1;
        var corrupt = new MockMultipartFile("image", "test.png", "image/png", broken);
        assertThatThrownBy(() -> ImageFileValidator.inspectPublic(corrupt))
                .isInstanceOf(FileException.class).hasMessageContaining("위치 정보");
    }

    @Test void bothStoreCoversUseThePublicPngOrientation() throws Exception {
        var pixels = new BufferedImage(900, 450, BufferedImage.TYPE_INT_RGB);
        var random = new java.util.Random(17);
        pixels.setRGB(0, 0, 900, 450, random.ints(900 * 450).toArray(), 0, 900);
        var raw = new ByteArrayOutputStream();
        ImageIO.write(pixels, "png", raw);
        var out = new ByteArrayOutputStream();
        byte[] image = raw.toByteArray();
        out.write(image, 0, 33);
        out.writeBytes(pngChunk("eXIf", tiff(6)));
        out.write(image, 33, image.length - 33);
        var clean = ImageFileValidator.inspectPublic(new MockMultipartFile("image", "test.png", "image/png", out.toByteArray()));
        var covers = StoreCoverVariants.from(clean);
        assertThat(covers).isNotNull();
        for (byte[] bytes : new byte[][]{covers.compact(), covers.card()}) {
            var cover = ImageIO.read(new ByteArrayInputStream(bytes));
            assertThat(cover.getHeight()).isEqualTo(cover.getWidth() * 2);
        }
    }

    private byte[] pngChunk(String type, byte[] data) {
        ByteBuffer result = ByteBuffer.allocate(data.length + 12).putInt(data.length)
                .put(type.getBytes(StandardCharsets.US_ASCII)).put(data);
        CRC32 crc = new CRC32();
        crc.update(result.array(), 4, data.length + 4);
        return result.putInt((int) crc.getValue()).array();
    }

    @Test void gifKeepsFramesAndLoopControlButDropsCommentsAndApplicationMetadata() throws Exception {
        byte[] gif = animatedGif();
        int offset = secondGifFrame(gif);
        var out = new ByteArrayOutputStream();
        out.write(gif, 0, offset);
        out.writeBytes("\041\377\013NETSCAPE2.0\003\001\000\000\000".getBytes(StandardCharsets.ISO_8859_1));
        var expected = new ByteArrayOutputStream();
        expected.writeBytes(out.toByteArray());
        expected.write(gif, offset, gif.length - offset);
        out.writeBytes(new byte[]{0x21, -2, (byte) PRIVATE.length});
        out.writeBytes(PRIVATE);
        out.writeBytes(new byte[]{0, 0x21, -1, 11});
        out.writeBytes(PRIVATE);
        out.write(0);
        out.write(gif, offset, gif.length - offset);
        var clean = ImageFileValidator.inspectPublic(new MockMultipartFile("image", "test.gif", "image/gif", out.toByteArray()));
        assertThat(clean.bytes()).isEqualTo(expected.toByteArray());
    }

    @Test void webpRetainsAnimatedPayloadAndRepairsFlagsAndRiffLength() {
        byte[] header = canvas(2, 2);
        header[8] = 0x0e;
        byte[] animation = chunk("ANIM", new byte[6]);
        byte[] frame = frame(0, 0, 2, 2, bitstream("VP8L", 2, 2));
        var image = webp(header, animation, frame, chunk("EXIF", tiff(1)), chunk("XMP ", PRIVATE));
        header[8] = 2;
        var expected = ImageFileValidator.inspect(webp(header, animation, frame));
        assertThat(ImageFileValidator.inspectPublic(image)).isEqualTo(expected);
    }

    @Test
    void acceptsDecodedImageAndUsesItsActualMetadata() throws Exception {
        MockMultipartFile file = png("photo.png", "image/png", 12, 7);

        ImageFileValidator.ValidatedImage image = ImageFileValidator.inspect(file);

        assertThat(image.contentType()).isEqualTo("image/png");
        assertThat(image.extension()).isEqualTo(".png");
        assertThat(image.width()).isEqualTo(12);
        assertThat(image.height()).isEqualTo(7);
        assertThat(image.bytes()).isEqualTo(file.getBytes());
    }

    @Test
    void rejectsAClientMimeTypeThatDisagreesWithTheBytes() {
        MockMultipartFile file = png("photo.jpg", "image/jpeg", 2, 2);

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class)
                .hasMessageContaining("실제 형식");
    }

    @Test
    void rejectsMagicBytesWithoutADecodableImage() {
        MockMultipartFile file = new MockMultipartFile(
                "image", "broken.png", "image/png",
                new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3});

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class)
                .hasMessageContaining("디코딩");
    }

    @Test
    void rejectsWebpCanvasHeaderWithoutAnImageFrame() {
        byte[] vp8xOnly = new byte[]{
                'R', 'I', 'F', 'F', 22, 0, 0, 0,
                'W', 'E', 'B', 'P',
                'V', 'P', '8', 'X', 10, 0, 0, 0,
                0, 0, 0, 0, 0, 0, 0, 0, 0, 0
        };
        MockMultipartFile file = new MockMultipartFile(
                "image", "canvas-only.webp", "image/webp", vp8xOnly);

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class)
                .hasMessageContaining("이미지 프레임");
    }

    @ParameterizedTest
    @ValueSource(strings = {"VP8 ", "VP8L"})
    void rejectsOversizedBitstreamBehindSmallWebpCanvas(String type) {
        var file = webp(canvas(1, 1), bitstream(type, 8_193, 1));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("8192px");
        assertThatThrownBy(() -> ImageFileValidator.readDimensions(file))
                .isInstanceOf(FileException.class).hasMessageContaining("8192px");
    }

    @Test
    void rejectsWebpBitstreamThatDisagreesWithCanvas() {
        var file = webp(canvas(2, 2), bitstream("VP8L", 1, 1));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("일치하지");
    }

    @Test
    void rejectsOversizedAnimationFrameBehindSmallWebpCanvas() {
        var file = webp(canvas(1, 1), frame(0, 0, 8_193, 1, bitstream("VP8L", 8_193, 1)));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("8192px");
    }

    @Test
    void rejectsOversizedBitstreamBehindSmallAnimationFrame() {
        var file = webp(canvas(1, 1), frame(0, 0, 1, 1, bitstream("VP8L", 8_193, 1)));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("8192px");
    }

    @Test
    void rejectsAnimationBitstreamThatDisagreesWithFrame() {
        var file = webp(canvas(2, 2), frame(0, 0, 2, 2, bitstream("VP8L", 1, 1)));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("일치하지");
    }

    @Test
    void rejectsAnimationFrameOutsideWebpCanvas() {
        var file = webp(canvas(3, 3), frame(1, 0, 2, 2, bitstream("VP8L", 2, 2)));

        assertThatThrownBy(() -> ImageFileValidator.inspect(file))
                .isInstanceOf(FileException.class).hasMessageContaining("캔버스 범위");
    }

    @Test
    void preservesCanvasDimensionsForSmallerAnimationFrame() {
        var file = webp(canvas(3, 3), frame(1, 1, 1, 1, bitstream("VP8L", 1, 1)));

        var image = ImageFileValidator.inspect(file);

        assertThat(image.width()).isEqualTo(3);
        assertThat(image.height()).isEqualTo(3);
    }

    private MockMultipartFile webp(byte[]... chunks) {
        var body = new ByteArrayOutputStream();
        body.writeBytes("WEBP".getBytes(StandardCharsets.US_ASCII));
        for (byte[] chunk : chunks) body.writeBytes(chunk);
        return new MockMultipartFile("image", "photo.webp", "image/webp", chunk("RIFF", body.toByteArray()));
    }

    @Test
    void acceptsAnimatedGifAndPreservesItsOriginalFrames() throws Exception {
        byte[] bytes = animatedGif();
        var image = ImageFileValidator.inspect(new MockMultipartFile("image", "animated.gif", "image/gif", bytes));
        assertThat(image.bytes()).isEqualTo(bytes);
        assertThat(image.width()).isEqualTo(2);
        assertThat(image.height()).isEqualTo(2);
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(ints = {8193, 65535})
    void rejectsOversizedGifFramesAfterTheFirstImage(int dimension) throws Exception {
        byte[] bytes = animatedGif();
        int second = secondGifFrame(bytes);
        littleEndian(bytes, second + 5, dimension, 2);
        assertThatThrownBy(() -> ImageFileValidator.inspect(new MockMultipartFile("image", "hidden-frame.gif", "image/gif", bytes)))
                .isInstanceOf(FileException.class);
        assertThatThrownBy(() -> ImageFileValidator.readDimensions(new MockMultipartFile("image", "hidden-frame.gif", "image/gif", bytes)))
                .isInstanceOf(FileException.class);
    }

    @Test
    void rejectsGifFrameOffsetsOutsideTheLogicalCanvas() throws Exception {
        byte[] bytes = animatedGif();
        littleEndian(bytes, secondGifFrame(bytes) + 1, 2, 2);
        assertThatThrownBy(() -> ImageFileValidator.inspect(new MockMultipartFile("image", "outside.gif", "image/gif", bytes)))
                .isInstanceOf(FileException.class);
    }

    @Test
    void validatesGifLogicalCanvasEvenWhenTheFirstFrameIsSmall() throws Exception {
        byte[] bytes = animatedGif();
        littleEndian(bytes, 6, ImageFileValidator.MAX_DIMENSION + 1, 2);
        assertThatThrownBy(() -> ImageFileValidator.inspect(new MockMultipartFile("image", "canvas.gif", "image/gif", bytes)))
                .isInstanceOf(FileException.class);
    }

    @Test
    void acceptsPartialGifFramesWithinALargerLogicalCanvas() throws Exception {
        byte[] bytes = animatedGif();
        littleEndian(bytes, 6, 4, 2);
        littleEndian(bytes, 8, 4, 2);
        assertThat(ImageFileValidator.inspect(new MockMultipartFile("image", "partial.gif", "image/gif", bytes)).contentType()).isEqualTo("image/gif");
    }

    @Test
    void rejectsGifWithATruncatedLaterFrame() throws Exception {
        byte[] bytes = animatedGif();
        byte[] truncated = java.util.Arrays.copyOf(bytes, bytes.length - 3);
        assertThatThrownBy(() -> ImageFileValidator.inspect(new MockMultipartFile("image", "truncated.gif", "image/gif", truncated)))
                .isInstanceOf(FileException.class);
    }

    private byte[] animatedGif() throws Exception {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "gif", output);
        byte[] single = output.toByteArray();
        int first = 13 + ((single[10] & 0x80) == 0 ? 0 : 3 * (1 << ((single[10] & 7) + 1)));
        if (single[first] != 0x2c || single[single.length - 1] != 0x3b) throw new IllegalStateException("Synthetic GIF layout changed");
        output.reset();
        output.write(single, 0, single.length - 1);
        output.write(single, first, single.length - first);
        return output.toByteArray();
    }

    private int secondGifFrame(byte[] bytes) throws Exception {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "gif", output);
        return output.size() - 1;
    }

    private byte[] canvas(int width, int height) {
        byte[] payload = new byte[10];
        littleEndian(payload, 4, width - 1, 3);
        littleEndian(payload, 7, height - 1, 3);
        return chunk("VP8X", payload);
    }

    private byte[] frame(int x, int y, int width, int height, byte[] bitstream) {
        byte[] payload = new byte[16 + bitstream.length];
        littleEndian(payload, 0, x, 3);
        littleEndian(payload, 3, y, 3);
        littleEndian(payload, 6, width - 1, 3);
        littleEndian(payload, 9, height - 1, 3);
        System.arraycopy(bitstream, 0, payload, 16, bitstream.length);
        return chunk("ANMF", payload);
    }

    private byte[] bitstream(String type, int width, int height) {
        if ("VP8L".equals(type)) {
            byte[] payload = new byte[5];
            payload[0] = 0x2f;
            littleEndian(payload, 1, (width - 1) | ((height - 1) << 14), 4);
            return chunk(type, payload);
        }
        byte[] payload = new byte[10];
        payload[3] = (byte) 0x9d;
        payload[4] = 0x01;
        payload[5] = 0x2a;
        littleEndian(payload, 6, width, 2);
        littleEndian(payload, 8, height, 2);
        return chunk(type, payload);
    }

    private byte[] chunk(String type, byte[] payload) {
        byte[] chunk = new byte[8 + payload.length + (payload.length & 1)];
        System.arraycopy(type.getBytes(StandardCharsets.US_ASCII), 0, chunk, 0, 4);
        littleEndian(chunk, 4, payload.length, 4);
        System.arraycopy(payload, 0, chunk, 8, payload.length);
        return chunk;
    }

    private void littleEndian(byte[] bytes, int offset, int value, int length) {
        for (int index = 0; index < length; index++) bytes[offset + index] = (byte) (value >>> (index * 8));
    }

    private MockMultipartFile png(String filename, String contentType, int width, int height) {
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "png", output);
            return new MockMultipartFile("image", filename, contentType, output.toByteArray());
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }
}
