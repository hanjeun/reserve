package kr.it.reserve.file.service;

import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.file.entity.SupportMailPhoto;
import kr.it.reserve.file.repository.SupportMailPhotoRepository;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.ImageFileValidator.ValidatedImage;
import kr.it.reserve.global.error.FileException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class SupportMailPhotos {
    public static final int MAX_PHOTOS = 3;
    public static final int MAX_PHOTO_BYTES = 2 * 1024 * 1024;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    private final SupportMailPhotoRepository photos;

    public static List<ValidatedImage> validateUploads(List<MultipartFile> uploads) {
        if (uploads == null || uploads.isEmpty()) return List.of();
        if (uploads.size() > MAX_PHOTOS) throw FileException.invalid("사진은 최대 3장까지 첨부할 수 있어요.");
        List<ValidatedImage> result = new ArrayList<>(uploads.size());
        for (MultipartFile upload : uploads) {
            if (upload.getSize() > MAX_PHOTO_BYTES) {
                throw new FileException("사진은 한 장당 2MB 이하로 첨부해주세요.", HttpStatus.PAYLOAD_TOO_LARGE);
            }
            ValidatedImage photo = ImageFileValidator.inspect(upload);
            if (!supportedType(photo.contentType())) {
                throw FileException.invalid("JPG, PNG, WebP 사진을 첨부해주세요.");
            }
            result.add(photo);
        }
        return result;
    }

    public static boolean supportedType(String contentType) {
        return contentType != null && TYPES.contains(contentType.toLowerCase(Locale.ROOT));
    }

    public static String filename(ValidatedImage image, int number) {
        return "photo-" + number + image.extension();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void saveInquiry(Long inquiryId, List<ValidatedImage> images) {
        save(inquiryId, null, images);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void saveSent(Long sentMailId, List<ValidatedImage> images) {
        save(null, sentMailId, images);
    }

    private void save(Long inquiryId, Long sentMailId, List<ValidatedImage> images) {
        for (int i = 0; i < images.size(); i++) {
            ValidatedImage image = images.get(i);
            photos.save(new SupportMailPhoto(inquiryId, sentMailId, filename(image, i + 1),
                    image.contentType(), image.bytes()));
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void saveInboundAttachments(Long inquiryId, List<MailAttachment> files) {
        saveAttachments(inquiryId, null, files);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void saveSentAttachments(Long sentMailId, List<MailAttachment> files) {
        saveAttachments(null, sentMailId, files);
    }

    private void saveAttachments(Long inquiryId, Long sentMailId, List<MailAttachment> files) {
        for (MailAttachment file : files) {
            photos.save(new SupportMailPhoto(inquiryId, sentMailId, file.filename(), file.contentType(),
                    file.contentId(), file.bytes()));
        }
    }

    @Transactional(readOnly = true)
    public Map<Long, List<MailAttachmentInfo>> listByMessageIds(boolean received, Collection<Long> ids) {
        if (ids.isEmpty()) return Map.of();
        var rows = received ? photos.listReceived(ids) : photos.listSent(ids);
        Map<Long, List<MailAttachmentInfo>> messages = new HashMap<>();
        for (var row : rows) {
            // 조회 가능한 메일에 첨부가 없는 경우와 휴지통에 있는 메일을 구분한다.
            var files = messages.computeIfAbsent(row.getParentId(), ignored -> new ArrayList<>());
            if (row.getId() != null) files.add(new MailAttachmentInfo(row.getId(), row.getFilename(),
                    row.getContentType(), row.getByteCount(), row.getContentId()));
        }
        return messages;
    }

    @Transactional(readOnly = true)
    public List<MailAttachmentInfo> listAttachments(boolean received, Long messageId) {
        var files = listByMessageIds(received, List.of(messageId)).get(messageId);
        if (files == null) throw attachmentMissing();
        return files;
    }

    @Transactional(readOnly = true)
    public ResponseEntity<byte[]> attachment(boolean received, Long messageId, Long attachmentId, boolean preview) {
        var file = (received ? photos.findByIdAndInquiryId(attachmentId, messageId)
                : photos.findByIdAndSentMailId(attachmentId, messageId)).orElseThrow(SupportMailPhotos::attachmentMissing);
        return attachmentResponse(file.getFilename(), file.getContentType(), file.getContent(), preview);
    }

    public static ResponseEntity<byte[]> attachmentResponse(MailAttachment file, boolean preview) {
        return attachmentResponse(file.filename(), file.contentType(), file.bytes(), preview);
    }

    private static ResponseEntity<byte[]> attachmentResponse(String filename, String type, byte[] bytes, boolean preview) {
        boolean inline = preview && (supportedType(type)
                || "application/pdf".equals(type) || "text/plain".equals(type) || "text/csv".equals(type));
        var disposition = inline ? ContentDisposition.inline() : ContentDisposition.attachment();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "sandbox; default-src 'none'")
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.filename(filename, StandardCharsets.UTF_8).build().toString())
                .contentType(inline ? MediaType.parseMediaType(type) : MediaType.APPLICATION_OCTET_STREAM)
                .body(bytes);
    }

    private static FileException attachmentMissing() {
        return new FileException("첨부 파일을 찾을 수 없어요.", HttpStatus.NOT_FOUND);
    }

    public List<Long> inquiryIds(Long inquiryId) {
        return photos.findInquiryPhotoIds(inquiryId);
    }

    public List<Long> sentIds(Long sentMailId) {
        return photos.findSentPhotoIds(sentMailId);
    }

    public ResponseEntity<byte[]> inquiryPhoto(Long inquiryId, Long photoId) {
        return response(photos.findByIdAndInquiryId(photoId, inquiryId).orElseThrow(SupportMailPhotos::notFound));
    }

    public ResponseEntity<byte[]> sentPhoto(Long sentMailId, Long photoId) {
        return response(photos.findByIdAndSentMailId(photoId, sentMailId).orElseThrow(SupportMailPhotos::notFound));
    }

    private static ResponseEntity<byte[]> response(SupportMailPhoto photo) {
        if (!supportedType(photo.getContentType())) throw notFound();
        return attachmentResponse(photo.getFilename(), photo.getContentType(), photo.getContent(), true);
    }

    private static FileException notFound() {
        return new FileException("첨부 사진을 찾을 수 없어요.", HttpStatus.NOT_FOUND);
    }
}
