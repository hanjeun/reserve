package kr.it.reserve.file;

import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.global.error.FileException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MailAttachmentTest {
    private static final byte[] TEXT = "제목,내용\n접수,확인".getBytes(StandardCharsets.UTF_8);

    @Test
    void normalizesDeclaredTypesNamesAndSafeInlineIds() {
        var file = new MailAttachment("C:\\fakepath\\가게\r\n\u202E.CSV", "application/vnd.ms-excel", "<file@example.test>", TEXT);
        assertThat(file.filename()).isEqualTo("가게.csv");
        assertThat(file.contentType()).isEqualTo("text/csv");
        assertThat(file.contentId()).isEqualTo("file@example.test");
        assertThat(new MailAttachment("CON.txt", "text/plain; charset=utf-8", null, TEXT).filename()).isEqualTo("_CON.txt");
        assertThat(MailAttachment.describe(null, "image/jpeg", null).filename()).isEqualTo("attachment.jpg");
        assertThat(MailAttachment.describe("..  . .png", null, null).filename()).isEqualTo("attachment.png");
        var longName = MailAttachment.describe("가".repeat(150) + ".pdf", null, "<a>\nb");
        assertThat(longName.filename()).endsWith(".pdf");
        assertThat(longName.filename().getBytes(StandardCharsets.UTF_8)).hasSizeLessThanOrEqualTo(255);
        assertThat(longName.contentId()).isNull();
        var preview = SupportMailPhotos.attachmentResponse(file, true);
        assertThat(preview.getHeaders().getContentDisposition().isInline()).isTrue();
        assertThat(preview.getHeaders().getContentDisposition().getFilename()).isEqualTo(file.filename());
        assertThat(preview.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
    }

    @Test
    void rejectsUnsupportedExtensionsDisguisedFilesAndBinaryText() {
        for (String name : List.of("bad.pdf", "bad.jpg", "bad.png", "bad.webp", "bad.exe", "bad.svg", "bad.zip", "bad.docx")) {
            assertThatThrownBy(() -> new MailAttachment(name, "application/octet-stream", null, TEXT))
                    .isInstanceOf(FileException.class);
        }
        assertThatThrownBy(() -> new MailAttachment("wrong.txt", "image/png", null, TEXT)).isInstanceOf(FileException.class);
        assertThatThrownBy(() -> new MailAttachment("wrong.csv", "text/plain", null, new byte[]{0}))
                .isInstanceOf(FileException.class);
        assertThatThrownBy(() -> new MailAttachment("empty.txt", null, null, new byte[0])).isInstanceOf(FileException.class);
        assertThatThrownBy(() -> MailAttachment.describe("a".repeat(4096) + ".txt", null, null)).isInstanceOf(FileException.class);
    }

    @Test
    void mailLimitsApplyToTheEntireUploadAndDoNotBroadenThePublicPhotoForm() {
        MultipartFile file = new MockMultipartFile("photos", "data.txt", null, TEXT);
        assertThat(MailAttachment.validateUploads(List.of(file))).hasSize(1);
        assertThatThrownBy(() -> SupportMailPhotos.validateUploads(List.of(file))).isInstanceOf(FileException.class);
        assertThatThrownBy(() -> MailAttachment.validateUploads(Collections.nCopies(7, file))).isInstanceOf(FileException.class);
        MultipartFile overBudget = new MockMultipartFile("photos", "data.txt", null, TEXT) {
            @Override public long getSize() { return MailAttachment.MAX_BYTES; }
        };
        assertThatThrownBy(() -> MailAttachment.validateUploads(List.of(file, overBudget)))
                .isInstanceOfSatisfying(FileException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE));
    }

    @ParameterizedTest
    @CsvSource({"docx, word/document.xml", "xlsx, xl/workbook.xml", "pptx, ppt/presentation.xml", "zip, a/readme.txt"})
    void verifiesOfficePackagesButOnlyOffersDownload(String extension, String path) throws Exception {
        var file = new MailAttachment("report." + extension, "application/zip", null, archive(path));
        var response = SupportMailPhotos.attachmentResponse(file, true);
        assertThat(response.getHeaders().getContentDisposition().isAttachment()).isTrue();
        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_OCTET_STREAM);
        assertThat(response.getBody()).isEqualTo(file.bytes());
    }

    @Test
    void rejectsUnsafeOrMismatchedArchives() {
        assertThatThrownBy(() -> new MailAttachment("x.docx", null, null, archive("xl/workbook.xml")))
                .isInstanceOf(FileException.class);
        assertThatThrownBy(() -> new MailAttachment("x.zip", null, null, archive("../escape.txt")))
                .isInstanceOf(FileException.class);
        assertThatThrownBy(() -> new MailAttachment("x.zip", null, null, archive("nested\\..")))
                .isInstanceOf(FileException.class);
        assertThatThrownBy(() -> new MailAttachment("x.zip", null, null, archive("word/vbaProject.bin")))
                .isInstanceOf(FileException.class);
    }

    private static byte[] archive(String name) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            for (String part : List.of("[Content_Types].xml", name)) {
                zip.putNextEntry(new ZipEntry(part));
                zip.write(TEXT);
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
