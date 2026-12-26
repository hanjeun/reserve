package kr.it.reserve.chat.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.SendChatImageRequest;
import kr.it.reserve.chat.service.ChatImageService;
import kr.it.reserve.chat.service.ChatAttachmentFilename;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.ChatDocumentValidator;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.Map;
import java.nio.charset.StandardCharsets;
import java.util.function.Function;

@RestController
@RequestMapping("/api/chat")
@RequiredArgsConstructor
@PreAuthorize("isAuthenticated()")
public class ChatImageController {
    public static final String BROWSER_CACHE_KEY_HEADER = "X-Chat-Cache-Key";
    private final ChatImageService images;
    private final RateLimiter limiter;

    @GetMapping("/images/config")
    public ApiResponse<Map<String, Object>> config() {
        boolean enabled = images.isEnabled();
        return ApiResponse.success(Map.of("enabled", enabled, "maxBytes", ImageFileValidator.MAX_FILE_BYTES,
                "documentsEnabled", enabled, "maxDocumentBytes", ChatDocumentValidator.MAX_BYTES), "첨부 설정 조회 성공");
    }

    @PostMapping(value = "/rooms/{roomId}/images", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ApiResponse<ChatMessageResponse>> send(@PathVariable Long roomId,
            @RequestPart("image") MultipartFile image, @Valid @ModelAttribute SendChatImageRequest request,
            HttpServletRequest httpRequest) {
        return sendGuarded(httpRequest, member -> images.send(member, roomId, image, request));
    }

    @PostMapping(value = "/rooms/{roomId}/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ApiResponse<ChatMessageResponse>> sendDocument(@PathVariable Long roomId,
            @RequestPart("file") MultipartFile file, @Valid @ModelAttribute SendChatImageRequest request,
            HttpServletRequest httpRequest) {
        return sendGuarded(httpRequest, member -> images.sendDocument(member, roomId, file, request));
    }

    private ResponseEntity<ApiResponse<ChatMessageResponse>> sendGuarded(HttpServletRequest httpRequest,
            Function<Member, ChatMessageResponse> send) {
        Member member = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        if (!limiter.tryConsume(member.getId().toString(), RateLimiter.Policy.CHAT_MEMBER_SEND)
                || !limiter.tryConsume(IpExtractor.extract(httpRequest), RateLimiter.Policy.CHAT_SEND)) {
            return ResponseEntity.status(429).body(ApiResponse.error("조금 천천히 보내주세요."));
        }
        return ResponseEntity.ok(ApiResponse.success(send.apply(member), "전송 완료"));
    }

    @RequestMapping(value = {"/images/{messageId:[0-9]+}", "/images/{messageId:[0-9]+}/thumbnail"}, method = RequestMethod.HEAD)
    public ResponseEntity<Void> checkRead(@PathVariable Long messageId) {
        return readable(images.assertReadable(attachmentReader(), messageId));
    }

    @RequestMapping(value = "/files/{messageId:[0-9]+}", method = RequestMethod.HEAD)
    public ResponseEntity<Void> checkDocumentRead(@PathVariable Long messageId) {
        return readable(images.assertDocumentReadable(attachmentReader(), messageId));
    }

    private static ResponseEntity<Void> readable(String key) {
        var response = ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header(HttpHeaders.PRAGMA, "no-cache");
        if (key != null) response.header(BROWSER_CACHE_KEY_HEADER, key);
        return response.build();
    }

    @GetMapping("/images/{messageId:[0-9]+}")
    public ResponseEntity<byte[]> read(@PathVariable Long messageId) {
        var image = images.read(attachmentReader(), messageId);
        return imageResponse(image);
    }

    @GetMapping("/images/{messageId:[0-9]+}/thumbnail")
    public ResponseEntity<byte[]> thumbnail(@PathVariable Long messageId) {
        return imageResponse(images.thumbnail(attachmentReader(), messageId));
    }

    @GetMapping("/files/{messageId:[0-9]+}")
    public ResponseEntity<byte[]> readDocument(@PathVariable Long messageId) {
        return documentResponse(images.readDocument(attachmentReader(), messageId));
    }

    private Member attachmentReader() {
        Member member = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        var policy = RateLimiter.Policy.CHAT_ATTACHMENT_READ;
        if (!limiter.tryConsume("member:" + member.getId(), policy)) {
            throw ResourceLimitException.exceeded("채팅 첨부 조회", policy.refillDuration().toMillis());
        }
        return member;
    }

    static ResponseEntity<byte[]> imageResponse(ChatImageService.ImageContent image) {
        return attachmentResponse(image, ContentDisposition.inline(), MediaType.parseMediaType(image.contentType()));
    }

    static ResponseEntity<byte[]> documentResponse(ChatImageService.ImageContent file) {
        return attachmentResponse(file, ContentDisposition.attachment(), MediaType.APPLICATION_OCTET_STREAM);
    }

    private static ResponseEntity<byte[]> attachmentResponse(ChatImageService.ImageContent attachment,
            ContentDisposition.Builder disposition, MediaType type) {
        var response = ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.PRAGMA, "no-cache").header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.filename(
                        ChatAttachmentFilename.forDownload(attachment.originalFilename(), attachment.contentType()), StandardCharsets.UTF_8).build().toString())
                .contentType(type);
        if (attachment.browserCacheKey() != null) response.header(BROWSER_CACHE_KEY_HEADER, attachment.browserCacheKey());
        return response.body(attachment.bytes());
    }
}
