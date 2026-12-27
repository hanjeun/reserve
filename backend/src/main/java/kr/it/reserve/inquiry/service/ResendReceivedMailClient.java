package kr.it.reserve.inquiry.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.InternetHeaders;
import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.global.error.FileException;
import kr.it.reserve.global.error.InquiryException;
import kr.it.reserve.inquiry.dto.OriginalMailAttachmentInfo;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

@Component
@ConditionalOnProperty(name = "mail.resend-inbound.enabled", havingValue = "true")
public class ResendReceivedMailClient {
    private static final int MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final String RECEIVED = "/emails/receiving/{id}";
    private static final String RECEIVED_CID = RECEIVED + "?html_format=cid";
    private static final Set<String> CDN_HOSTS = Set.of("inbound-cdn.resend.com", "cdn.resend.app");
    private static final Pattern HEADER_END = Pattern.compile("\\r?\\n\\r?\\n");
    private static final Pattern LEGACY_PHOTO_NAME = Pattern.compile("photo-[1-3]\\.(jpg|png|webp)");
    private final RestClient client;
    private final RestClient downloads;
    private final ObjectMapper mapper;

    private enum Lookup {
        WEBHOOK, ORIGINAL;

        void check(int status) {
            // 수신 직후 조회 실패는 웹훅으로 재시도하되, 사라진 원문을 열 때는 저장 정보를 표시한다.
            if (this == ORIGINAL && (status == 404 || status == 410)) throw ResendInboundService.originalUnavailable();
            if (status < 200 || status >= 300) throw unavailable();
        }
    }

    @Autowired
    public ResendReceivedMailClient(ObjectMapper mapper, @Value("${mail.resend-inbound.api-key}") String apiKey) {
        this(mapper, clientBuilder(), apiKey);
    }

    ResendReceivedMailClient(ObjectMapper mapper, RestClient.Builder builder, String apiKey) {
        if (apiKey.isBlank()) throw new IllegalStateException("A Resend receiving API key is required");
        this.mapper = mapper;
        this.downloads = builder.clone().build();
        this.client = builder.baseUrl("https://api.resend.com")
                .defaultHeaders(headers -> headers.setBearerAuth(apiKey)).build();
    }

    Optional<JsonNode> retrieve(UUID emailId) {
        return retrieve(emailId, RECEIVED_CID, Lookup.WEBHOOK);
    }

    Optional<JsonNode> retrieveOriginal(UUID emailId) {
        // 인라인 이미지 변환으로 응답이 커지면 CID 본문과 별도 첨부를 사용한다.
        return retrieve(emailId, RECEIVED, Lookup.ORIGINAL)
                .or(() -> retrieve(emailId, RECEIVED_CID, Lookup.ORIGINAL));
    }

    Optional<String> retrieveRaw(UUID emailId, JsonNode raw, String messageId) {
        URI url = cdnUrl(raw.path("download_url").asText(""), "/receiving/raw/" + emailId);
        if (url == null || url.getRawQuery() == null || url.getRawQuery().isBlank()) return Optional.empty();
        long size = raw.path("size").asLong(-1);
        if (size == 0 || size > MAX_RESPONSE_BYTES) return Optional.empty();
        // 서명된 URL은 인증 헤더가 없는 별도 클라이언트에서만 사용한다.
        try {
            return downloads.get().uri(url).exchange((request, response) -> {
                int status = response.getStatusCode().value();
                if (status == 429 || status >= 500) throw unavailable();
                long length = response.getHeaders().getContentLength();
                if (status != 200 || length > MAX_RESPONSE_BYTES) return Optional.empty();
                byte[] bytes = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
                if (bytes.length > MAX_RESPONSE_BYTES || (size > 0 && size != bytes.length)
                        || (length >= 0 && length != bytes.length)) return Optional.empty();
                return rawText(bytes, messageId);
            });
        } catch (RestClientException failure) {
            throw unavailable();
        }
    }

    private static Optional<String> rawText(byte[] bytes, String messageId) {
        // 원문을 다르게 표시할 수 있는 문자 대체, 부분 응답, 다른 메일의 헤더는 허용하지 않는다.
        try {
            String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            if (text.indexOf('\0') >= 0 || !HEADER_END.matcher(text).region(0, Math.min(text.length(), 65_536)).find()) {
                return Optional.empty();
            }
            var headers = new InternetHeaders(new ByteArrayInputStream(bytes));
            if (headers.getHeader("From") == null) return Optional.empty();
            if (messageId != null && !messageId.equals(MailThreadHeaders.validId(headers.getHeader("Message-ID", ",")))) {
                return Optional.empty();
            }
            return Optional.of(text);
        } catch (CharacterCodingException | MessagingException invalid) {
            return Optional.empty();
        }
    }

    private Optional<JsonNode> retrieve(UUID emailId, String path, Lookup lookup) {
        Optional<JsonNode> mail = readJson(client.get().uri(path, emailId), lookup);
        if (mail.isPresent() && !emailId.toString().equalsIgnoreCase(mail.get().path("id").asText())) {
            throw unavailable();
        }
        return mail;
    }

    List<MailAttachment> retrieveAttachments(UUID emailId, JsonNode attachments) {
        var candidates = attachmentCandidates(attachments, Map.of());
        boolean needsSize = attachments.valueStream().anyMatch(file -> file.hasNonNull("id") && !file.hasNonNull("size"));
        if (candidates.isEmpty() && !needsSize) return List.of();
        JsonNode listing = readJson(client.get().uri(RECEIVED + "/attachments", emailId), Lookup.WEBHOOK)
                .orElseThrow(ResendReceivedMailClient::unavailable);
        JsonNode items = listing.path("data");
        if (!items.isArray()) throw unavailable();
        var byId = new HashMap<String, JsonNode>();
        for (JsonNode item : items) byId.put(item.path("id").asText(), item);
        if (needsSize) candidates = attachmentCandidates(attachments, byId);
        List<MailAttachment> files = new ArrayList<>();
        for (var info : withinLimits(candidates)) {
            JsonNode item = byId.get(info.id().toString());
            if (item != null) download(emailId, info, item, Lookup.WEBHOOK).ifPresent(files::add);
            else if (listing.path("has_more").asBoolean()) {
                retrieveAttachment(emailId, info, Lookup.WEBHOOK).ifPresent(files::add);
            }
        }
        // 허용되지 않은 URL이나 손상된 파일은 실제 수신한 사진의 CID를 무효화하지 않는다.
        var duplicates = duplicateIds(files.stream().map(MailAttachment::contentId).toList());
        try {
            files.replaceAll(file -> duplicates.contains(file.contentId())
                    ? new MailAttachment(file.filename(), file.contentType(), null, file.bytes()) : file);
        } catch (FileException failure) {
            throw unavailable();
        }
        return files;
    }

    Optional<MailAttachment> retrieveAttachment(UUID emailId, OriginalMailAttachmentInfo info) {
        return retrieveAttachment(emailId, info, Lookup.ORIGINAL);
    }

    private Optional<MailAttachment> retrieveAttachment(UUID emailId, OriginalMailAttachmentInfo info, Lookup lookup) {
        JsonNode item = readJson(client.get().uri(RECEIVED + "/attachments/{attachment}",
                emailId, info.id()), lookup).orElseThrow(ResendReceivedMailClient::unavailable);
        return download(emailId, info, item, lookup);
    }

    public static List<OriginalMailAttachmentInfo> unstoredAttachments(JsonNode attachments, List<MailAttachmentInfo> saved) {
        return resolveAttachments(attachments, saved).unstored();
    }

    record ResolvedAttachments(List<OriginalMailAttachmentInfo> unstored, Map<Long, String> storedContentIds) {}

    private static List<OriginalMailAttachmentInfo> attachmentCandidates(JsonNode attachments, Map<String, JsonNode> listing) {
        List<OriginalMailAttachmentInfo> candidates = new ArrayList<>();
        Set<UUID> selected = new HashSet<>();
        for (JsonNode item : attachments) {
            String rawId = item.path("id").asText();
            // 웹훅에는 크기가 없다. 같은 메일의 동일한 파일 ID에서만 보완한다.
            var metadata = item.hasNonNull("size") ? item : listing.getOrDefault(rawId, item);
            long size = metadata.path("size").asLong(-1);
            if (size <= 0 || size > MailAttachment.MAX_BYTES) continue;
            try {
                UUID id = UUID.fromString(rawId);
                if (!id.toString().equalsIgnoreCase(rawId) || !selected.add(id)) continue;
                var desc = MailAttachment.describe(item.path("filename").asText(""),
                        item.path("content_type").asText(""), item.path("content_id").asText(null));
                candidates.add(new OriginalMailAttachmentInfo(id, desc.filename(), desc.contentType(), size, desc.contentId(), true));
            } catch (IllegalArgumentException | FileException invalid) {
                // 지원하지 않는 파일도 본문과 다른 첨부가 수신되는 것은 막지 않는다.
            }
        }
        return candidates;
    }

    private static Set<String> duplicateIds(List<String> ids) {
        Set<String> seen = new HashSet<>();
        Set<String> duplicates = new HashSet<>();
        for (String id : ids) {
            if (id != null && !seen.add(id)) duplicates.add(id);
        }
        return duplicates;
    }

    static ResolvedAttachments resolveAttachments(JsonNode attachments, List<MailAttachmentInfo> saved) {
        var candidates = attachmentCandidates(attachments, Map.of());
        var duplicates = duplicateIds(candidates.stream().map(OriginalMailAttachmentInfo::contentId).toList());
        // 이전 사진의 순번 이름은 원본 파일명이 아니다. CID와 원본 이름을 먼저 대조하고 양쪽에서 유일할 때만 연결한다.
        Map<Long, String> storedContentIds = new HashMap<>();
        for (var stored : saved.stream().sorted(Comparator.comparingInt(ResendReceivedMailClient::matchOrder)).toList()) {
            var matches = candidates.stream().filter(item -> matches(stored, item)).limit(2).toList();
            if (matches.size() != 1) continue;
            var item = matches.getFirst();
            if (saved.stream().filter(other -> matchOrder(other) == matchOrder(stored)
                    && matches(other, item)).count() != 1) continue;
            candidates.remove(item);
            if (stored.contentId() == null && item.contentId() != null && !duplicates.contains(item.contentId())
                    && item.contentType().startsWith("image/")) {
                storedContentIds.put(stored.id(), item.contentId());
            }
        }
        var result = withinLimits(candidates);
        result.replaceAll(item -> duplicates.contains(item.contentId())
                ? new OriginalMailAttachmentInfo(item.id(), item.filename(), item.contentType(), item.size(), null, true)
                : item);
        return new ResolvedAttachments(result, storedContentIds);
    }

    private static List<OriginalMailAttachmentInfo> withinLimits(List<OriginalMailAttachmentInfo> candidates) {
        int remaining = MailAttachment.MAX_BYTES;
        List<OriginalMailAttachmentInfo> result = new ArrayList<>();
        for (var item : candidates) {
            if (item.size() > remaining) continue;
            result.add(item);
            remaining -= (int) item.size();
            if (result.size() == MailAttachment.MAX_FILES) break;
        }
        return result;
    }

    private static int matchOrder(MailAttachmentInfo stored) {
        if (stored.contentId() != null) return 0;
        return LEGACY_PHOTO_NAME.matcher(stored.filename()).matches() ? 2 : 1;
    }

    private static boolean matches(MailAttachmentInfo stored, OriginalMailAttachmentInfo item) {
        if (stored.size() != item.size() || !stored.contentType().equals(item.contentType())) return false;
        if (stored.contentId() != null) return stored.contentId().equals(item.contentId());
        return stored.filename().equals(item.filename()) || LEGACY_PHOTO_NAME.matcher(stored.filename()).matches();
    }

    private Optional<MailAttachment> download(UUID emailId, OriginalMailAttachmentInfo info, JsonNode item, Lookup lookup) {
        String attachmentId = info.id().toString();
        if (!attachmentId.equals(item.path("id").asText()) || info.size() != item.path("size").asLong(-1)
                || info.size() <= 0 || info.size() > MailAttachment.MAX_BYTES) return Optional.empty();
        URI url = cdnUrl(item.path("download_url").asText(), "/" + emailId + "/attachments/" + attachmentId);
        if (url == null) return Optional.empty();
        try {
            var listed = MailAttachment.describe(info.filename(), item.path("content_type").asText(""), null);
            if (!listed.contentType().equals(info.contentType())) return Optional.empty();
            byte[] bytes = downloadBytes(url, (int) info.size(), lookup);
            if (bytes.length != info.size()) return Optional.empty();
            return Optional.of(new MailAttachment(info.filename(), info.contentType(), info.contentId(), bytes));
        } catch (FileException invalid) {
            if (invalid.getStatus().is5xxServerError() || invalid.getStatus() == HttpStatus.TOO_MANY_REQUESTS) throw unavailable();
            return Optional.empty();
        }
    }

    private static URI cdnUrl(String value, String path) {
        try {
            URI uri = URI.create(value);
            if ("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null
                    && CDN_HOSTS.contains(uri.getHost().toLowerCase(Locale.ROOT))
                    && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null && uri.getFragment() == null
                    && path.equals(uri.getRawPath())) return uri;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
        return null;
    }

    private byte[] downloadBytes(URI url, int size, Lookup lookup) {
        try {
            return downloads.get().uri(url).exchange((request, response) -> {
                lookup.check(response.getStatusCode().value());
                if (response.getHeaders().getContentLength() > size) return new byte[0];
                return response.getBody().readNBytes(size + 1);
            });
        } catch (RestClientException failure) {
            throw unavailable();
        }
    }

    private Optional<JsonNode> readJson(RestClient.RequestHeadersSpec<?> request, Lookup lookup) {
        try {
            return request.accept(MediaType.APPLICATION_JSON).exchange((outbound, response) -> {
                lookup.check(response.getStatusCode().value());
                byte[] body = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
                if (body.length > MAX_RESPONSE_BYTES) return Optional.empty();
                JsonNode mail = mapper.readTree(body);
                if (mail == null || !mail.isObject()) throw unavailable();
                return Optional.of(mail);
            });
        } catch (RestClientException failure) {
            throw unavailable();
        }
    }

    private static RestClient.Builder clientBuilder() {
        var factory = new SimpleClientHttpRequestFactory() {
            @Override
            protected void prepareConnection(HttpURLConnection connection, String method) throws IOException {
                super.prepareConnection(connection, method);
                connection.setInstanceFollowRedirects(false);
            }
        };
        factory.setConnectTimeout(Duration.ofSeconds(2));
        factory.setReadTimeout(Duration.ofSeconds(4));
        return RestClient.builder().requestFactory(factory);
    }

    private static InquiryException unavailable() {
        return new InquiryException("수신 메일을 불러오지 못했어요.", HttpStatus.SERVICE_UNAVAILABLE);
    }
}
