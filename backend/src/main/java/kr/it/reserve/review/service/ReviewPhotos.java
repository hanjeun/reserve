package kr.it.reserve.review.service;

import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.file.util.ImageThumbnail;
import kr.it.reserve.global.error.ReviewException;
import kr.it.reserve.review.entity.Review;
import kr.it.reserve.review.entity.ReviewPhoto;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

@Service
@RequiredArgsConstructor
public class ReviewPhotos {
    private static final int MAX_PHOTOS = 5;
    private static final long MAX_UPLOAD_BYTES = 7L * 1024 * 1024;
    private static final int THUMBNAIL_SIDE = 320;
    private static final int DISPLAY_SIDE = 960;
    private static final int DISPLAY_MAX_BYTES = 512 * 1024;
    private static final Set<String> CONTENT_TYPES = Set.of("image/jpeg", "image/png");

    private final ReviewImageCodec codec;
    private final FileStorageService storage;
    private final FileDeletionOutboxService deletions;
    private final Semaphore transfers = new Semaphore(2, true);

    record Staged(String key, Long ownerId, String contentType, int width, int height) {}

    private static List<ReviewPhoto> keptPhotos(List<ReviewPhoto> existing, List<Long> removedIds, int additions) {
        if (removedIds.size() > MAX_PHOTOS) {
            throw new ReviewException("사진 목록이 변경됐어요. 다시 불러와주세요.", HttpStatus.CONFLICT);
        }
        Set<Long> ids = new HashSet<>(removedIds);
        if (ids.size() != removedIds.size() || ids.contains(null)
                || !existing.stream().map(ReviewPhoto::getId).toList().containsAll(ids)) {
            throw new ReviewException("사진 목록이 변경됐어요. 다시 불러와주세요.", HttpStatus.CONFLICT);
        }
        if (existing.size() - ids.size() + additions > MAX_PHOTOS) {
            throw new ReviewException("리뷰에는 사진을 최대 5장 첨부할 수 있어요.", HttpStatus.BAD_REQUEST);
        }
        return existing.stream().filter(photo -> !ids.contains(photo.getId())).toList();
    }

    void validate(List<ReviewPhoto> existing, List<Long> removedIds, List<MultipartFile> files, List<String> order) {
        var kept = keptPhotos(existing, removedIds, files.size());
        if (files.stream().mapToLong(MultipartFile::getSize).sum() > MAX_UPLOAD_BYTES) {
            throw new ReviewException("첨부 사진을 합계 7MB 이하로 선택해주세요.", HttpStatus.PAYLOAD_TOO_LARGE);
        }
        if (files.stream().anyMatch(file -> file.isEmpty() || file.getContentType() == null || !CONTENT_TYPES.contains(file.getContentType()))) {
            throw new ReviewException("리뷰 사진은 JPG 또는 PNG로 첨부해주세요.", HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }

        photoPositions(kept, files.size(), order);
        if (!files.isEmpty()) requireKey();
    }

    @Transactional(propagation = Propagation.NEVER)
    List<Staged> stage(Long ownerId, List<MultipartFile> files) {
        String prefix = FileStoragePaths.reviewImage(ownerId);
        return files.stream().map(file -> transfer(() -> {
            var image = codec.inspect(file);
            byte[] small = codec.encrypt(makeThumbnail(image.bytes(), THUMBNAIL_SIDE), thumbnailContext(prefix));
            String key = storage.stageEncryptedReviewImage(codec.encrypt(image.bytes(), prefix), small, prefix);
            return new Staged(key, ownerId, image.contentType(), image.width(), image.height());
        })).toList();
    }

    void apply(Review review, List<Long> removedIds, List<Staged> staged, List<String> order) {
        if (staged.isEmpty() && removedIds.isEmpty() && order == null) return;
        var existing = review.getPhotos();
        var kept = keptPhotos(existing, removedIds, staged.size());
        var positions = photoPositions(kept, staged.size(), order);
        if (!removedIds.isEmpty()) {
            var removed = existing.stream().filter(photo -> removedIds.contains(photo.getId())).toList();
            enqueueDeletion(removed, review.getId());
            existing.removeAll(removed);
        }
        for (ReviewPhoto photo : kept) photo.moveTo(positions.get("e" + photo.getId()));
        for (int index = 0; index < staged.size(); index++) {
            var item = staged.get(index);
            if (!item.ownerId().equals(review.getMember().getId())) throw new IllegalStateException("Review photo owner changed");
            deletions.attachUpload(item.key());
            ReviewPhoto photo = new ReviewPhoto(review, item.key(), item.contentType(), item.width(), item.height());
            photo.moveTo(positions.get("n" + index));
            existing.add(photo);
        }
        existing.sort(Comparator.comparingInt(ReviewPhoto::getDisplayOrder));
    }

    private static Map<String, Integer> photoPositions(List<ReviewPhoto> kept, int addedCount, List<String> order) {
        List<String> expected = new ArrayList<>(kept.size() + addedCount);
        for (ReviewPhoto photo : kept) expected.add("e" + photo.getId());
        for (int index = 0; index < addedCount; index++) expected.add("n" + index);
        List<String> pieces = order == null ? expected : order;
        // 사진 교체·삭제와 순서 변경은 같은 현재 목록을 기준으로 적용한다.
        if (pieces.size() != expected.size() || !new HashSet<>(pieces).equals(Set.copyOf(expected))) {
            throw new ReviewException("사진 목록이 변경됐어요. 다시 불러와주세요.", HttpStatus.CONFLICT);
        }
        Map<String, Integer> positions = new HashMap<>();
        for (int index = 0; index < pieces.size(); index++) positions.put(pieces.get(index), index);
        return positions;
    }

    public void enqueueDeletion(List<ReviewPhoto> photos, Long reviewId) {
        for (ReviewPhoto photo : photos) deletions.enqueue(photo.getObjectKey(), "REVIEW_PHOTO", reviewId);
    }

    ImageContent read(ReviewPhoto photo, Size size) {
        String prefix = FileStoragePaths.reviewImage(photo.getReview().getMember().getId());
        return transfer(() -> switch (size) {
            case ORIGINAL -> new ImageContent(readOriginal(photo, prefix), photo.getContentType());
            case THUMBNAIL -> readThumbnail(photo, prefix);
            case DISPLAY -> Math.max(photo.getWidth(), photo.getHeight()) <= THUMBNAIL_SIDE
                    ? readThumbnail(photo, prefix) : readDisplay(photo, prefix);
        });
    }

    private byte[] readOriginal(ReviewPhoto photo, String prefix) {
        return codec.decrypt(storage.readEncryptedReviewImage(photo.getObjectKey(), prefix), prefix);
    }

    private ImageContent readThumbnail(ReviewPhoto photo, String prefix) {
        String context = thumbnailContext(prefix);
        byte[] encrypted = storage.readEncryptedReviewThumbnail(photo.getObjectKey(), prefix,
                () -> codec.encrypt(makeThumbnail(readOriginal(photo, prefix), THUMBNAIL_SIDE), context));
        return resizedImage(codec.decrypt(encrypted, context));
    }

    private ImageContent readDisplay(ReviewPhoto photo, String prefix) {
        String context = prefix + "/" + Size.DISPLAY.cacheVersion();
        byte[] encrypted = storage.readEncryptedReviewDisplay(photo.getObjectKey(), prefix, () -> {
            byte[] display = makeThumbnail(readOriginal(photo, prefix), DISPLAY_SIDE);
            if (display.length > DISPLAY_MAX_BYTES) display = makeThumbnail(display, 640);
            if (display.length > DISPLAY_MAX_BYTES) display = makeThumbnail(display, THUMBNAIL_SIDE);
            return codec.encrypt(display, context);
        });
        return resizedImage(codec.decrypt(encrypted, context));
    }

    private static ImageContent resizedImage(byte[] bytes) {
        return new ImageContent(bytes, (bytes[0] & 0xff) == 0x89 ? "image/png" : "image/jpeg");
    }

    private static byte[] makeThumbnail(byte[] bytes, int maxSide) {
        try { return ImageThumbnail.create(bytes, 1, maxSide); }
        catch (IllegalArgumentException exception) {
            throw new ReviewException("작은 사진을 만들 수 없어요.", HttpStatus.UNPROCESSABLE_ENTITY);
        }
    }

    private static String thumbnailContext(String prefix) {
        return prefix + "/thumbnail";
    }

    void requireKey() {
        if (!codec.isEnabled()) throw new ReviewException("리뷰 사진을 준비하고 있어요.", HttpStatus.SERVICE_UNAVAILABLE);
    }

    private <T> T transfer(Supplier<T> action) {
        try {
            if (!transfers.tryAcquire(5, TimeUnit.SECONDS)) {
                throw new ReviewException("잠시 후 사진을 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ReviewException("사진 요청이 중단됐어요. 다시 시도해주세요.", HttpStatus.SERVICE_UNAVAILABLE);
        }
        try { return action.get(); }
        finally { transfers.release(); }
    }

    public enum Size {
        ORIGINAL("original"), THUMBNAIL("thumbnail-v1"), DISPLAY("display-v1");

        private final String cacheVersion;

        Size(String cacheVersion) { this.cacheVersion = cacheVersion; }

        String cacheVersion() { return cacheVersion; }
    }

    public record ImageContent(byte[] bytes, String contentType) { }
}
