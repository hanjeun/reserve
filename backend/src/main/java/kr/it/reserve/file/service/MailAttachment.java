package kr.it.reserve.file.service;

import kr.it.reserve.file.util.ChatDocumentValidator;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.global.error.FileException;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.ZipInputStream;

/** 관리자 메일 수신과 발송이 같은 바이트 검사와 이름 규칙을 사용한다. */
public record MailAttachment(String filename, String contentType, String contentId, byte[] bytes) {
    public static final int MAX_FILES = 6;
    public static final int MAX_BYTES = 6 * 1024 * 1024;
    private static final Map<String, String> TYPES = Map.ofEntries(
            Map.entry("jpg", "image/jpeg"), Map.entry("jpeg", "image/jpeg"),
            Map.entry("png", "image/png"), Map.entry("webp", "image/webp"),
            Map.entry("txt", "text/plain"), Map.entry("csv", "text/csv"),
            Map.entry("pdf", "application/pdf"), Map.entry("zip", "application/zip"),
            Map.entry("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            Map.entry("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            Map.entry("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"));
    private static final Map<String, String> OFFICE_PARTS = Map.of(
            "docx", "word/document.xml", "xlsx", "xl/workbook.xml", "pptx", "ppt/presentation.xml");

    public MailAttachment {
        if (bytes == null || bytes.length == 0) throw FileException.invalid("빈 파일은 첨부할 수 없어요.");
        if (bytes.length > MAX_BYTES) throw tooLarge();
        Description description = describe(filename, contentType, contentId);
        filename = description.filename();
        contentType = description.contentType();
        contentId = description.contentId();
        switch (contentType) {
            case "image/jpeg", "image/png", "image/webp" -> ImageFileValidator.inspect(bytes, contentType, filename);
            case "text/plain", "text/csv" -> ChatDocumentValidator.verifyContent(bytes, "text/plain");
            case "application/pdf" -> ChatDocumentValidator.verifyContent(bytes, contentType);
            default -> verifyArchive(bytes, extension(filename));
        }
    }

    public static List<MailAttachment> validateUploads(List<MultipartFile> uploads) {
        if (uploads == null || uploads.isEmpty()) return List.of();
        if (uploads.size() > MAX_FILES) throw FileException.invalid("파일은 최대 6개까지 첨부할 수 있어요.");
        List<MailAttachment> files = new ArrayList<>(uploads.size());
        int remaining = MAX_BYTES;
        for (MultipartFile upload : uploads) {
            if (upload == null) throw FileException.invalid("첨부 파일을 읽지 못했어요.");
            if (upload.getSize() > remaining) throw tooLarge();
            try (var input = upload.getInputStream()) {
                byte[] bytes = input.readNBytes(remaining + 1);
                if (bytes.length > remaining) throw tooLarge();
                files.add(new MailAttachment(upload.getOriginalFilename(), upload.getContentType(), null, bytes));
                remaining -= bytes.length;
            } catch (IOException failure) {
                throw FileException.invalid("첨부 파일을 읽지 못했어요.");
            }
        }
        return files;
    }

    public record Description(String filename, String contentType, String contentId) {}

    public static Description describe(String name, String type, String cid) {
        if ((name != null && name.length() > 4096) || (type != null && type.length() > 512)) {
            throw FileException.invalid("첨부 파일의 이름과 형식을 확인해주세요.");
        }
        String mime = type == null ? "" : type.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
        if ("image/jpg".equals(mime)) mime = "image/jpeg";
        if ("application/x-zip-compressed".equals(mime)) mime = "application/zip";
        String file = name == null ? "" : name.substring(1 + Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')));
        file = file.replaceAll("[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}]", "")
                .replaceAll("[<>:\"|?*]", "_").strip();
        String suffix = extension(file);
        // 인라인 사진은 이름이 없거나 확장자가 없는 경우가 있다.
        if (suffix.isEmpty()) suffix = extensionForType(mime);
        String canonical = TYPES.get(suffix);
        if (canonical == null || !matches(suffix, mime, canonical)) {
            throw FileException.invalid("첨부 파일의 확장자와 형식을 확인해주세요.");
        }
        int dot = file.lastIndexOf('.');
        int start = 0;
        int end = dot < 0 ? file.length() : dot;
        while (start < end && (file.charAt(start) == '.' || Character.isWhitespace(file.charAt(start)))) start++;
        while (start < end && (file.charAt(end - 1) == '.' || Character.isWhitespace(file.charAt(end - 1)))) end--;
        String base = file.substring(start, end);
        if (base.isBlank()) base = "attachment";
        if (base.matches("(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\..*)?")) base = "_" + base;
        if (cid != null) {
            cid = cid.strip();
            if (cid.startsWith("<") && cid.endsWith(">")) cid = cid.substring(1, cid.length() - 1);
            if (!cid.matches("[A-Za-z0-9_.%+@=-]{1,255}")) cid = null;
        }
        return new Description(truncate(base, 254 - suffix.length()) + "." + suffix, canonical, cid);
    }

    private static boolean matches(String suffix, String mime, String canonical) {
        if (mime.isEmpty() || "application/octet-stream".equals(mime) || canonical.equals(mime)) return true;
        if ("csv".equals(suffix)) return "text/plain".equals(mime) || "application/vnd.ms-excel".equals(mime);
        return OFFICE_PARTS.containsKey(suffix) && "application/zip".equals(mime);
    }

    private static String extension(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String extensionForType(String mime) {
        if ("image/jpeg".equals(mime)) return "jpg";
        for (var type : TYPES.entrySet()) {
            if (type.getValue().equals(mime)) return type.getKey();
        }
        return "";
    }

    private static String truncate(String value, int budget) {
        int end = 0;
        while (end < value.length()) {
            int codePoint = value.codePointAt(end);
            budget -= codePoint < 128 ? 1 : codePoint < 2048 ? 2 : codePoint < 65536 ? 3 : 4;
            if (budget < 0) break;
            end += Character.charCount(codePoint);
        }
        return value.substring(0, end);
    }

    // 디스크에 풀지 않는다. 압축 해제량과 항목 수도 제한한다.
    private static void verifyArchive(byte[] bytes, String suffix) {
        String requiredPart = OFFICE_PARTS.get(suffix);
        boolean types = false;
        boolean part = false;
        var entries = new HashSet<String>();
        int remaining = 32 * 1024 * 1024;
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            byte[] buffer = new byte[8192];
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                String path = entry.getName().replace('\\', '/');
                if (path.isBlank() || path.length() > 512 || entries.size() >= 1024 || !entries.add(path)
                        || path.startsWith("/") || path.contains(":") || path.indexOf('\0') >= 0
                        || path.equals("..") || path.endsWith("/..") || ("/" + path).contains("/../")
                        || path.toLowerCase(Locale.ROOT).endsWith("vbaproject.bin")) throw invalidArchive();
                types |= "[Content_Types].xml".equals(path);
                part |= path.equals(requiredPart);
                int n;
                while ((n = zip.read(buffer)) != -1) {
                    remaining -= n;
                    if (remaining < 0) throw invalidArchive();
                }
            }
        } catch (IOException | IllegalArgumentException invalid) {
            throw invalidArchive();
        }
        if (entries.isEmpty() || (requiredPart != null && (!types || !part))) throw invalidArchive();
    }

    private static FileException invalidArchive() {
        return FileException.invalid("압축 파일이나 문서의 형식을 확인해주세요.");
    }

    private static FileException tooLarge() {
        return new FileException("첨부 파일은 모두 합쳐 6MB 이하로 올려주세요.", HttpStatus.PAYLOAD_TOO_LARGE);
    }
}
