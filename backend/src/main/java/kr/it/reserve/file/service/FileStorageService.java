package kr.it.reserve.file.service;

import kr.it.reserve.global.error.FileException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.DistributionSummary;
import io.micrometer.core.instrument.MeterRegistry;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.ChatDocumentValidator;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.file.util.StoreCoverVariants;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.io.IOException;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;

@Slf4j
@Service
public class FileStorageService {
    @Autowired private FileDeletionOutboxService uploadRecovery;

    private static final Set<String> MANAGED_ROOTS = Set.of("users", "notices", "system");
    private static final String HTTPS_PREFIX = "https://";
    private static final String PUBLIC_IMAGE_CACHE = "public, max-age=86400, must-revalidate";
    private static final String CHAT_VARIANT_MARKER = ".with-thumb.bin";
    private static final String CHAT_THUMB_SUFFIX = ".thumb.bin";
    private static final int CHAT_THUMB_MAX_BYTES = 512 * 1024 + 28;
    private static final int REVIEW_THUMB_MAX_BYTES = 512 * 1024 + 28;
    private static final Pattern CHAT_VARIANT_KEY = Pattern.compile(
            "(?:[^/]+/)*users/\\d+/chat/\\d+/[0-9a-f-]{36}\\.with-thumb\\.bin");

    @Value("${s3.bucket}")
    private String bucket;

    @Value("${s3.cloudfront}")
    private String cloudfrontDomain;

    @Value("${s3.region}")
    private String region;

    @Value("${s3.access-key}")
    private String accessKey;

    @Value("${s3.secret-key}")
    private String secretKey;

    /**
     * 환경별 S3 경로 prefix
     * - 운영: "" (env-prefix 없음) → users/1/profiles/xxx.jpg
     * - 로컬: "local"             → local/users/1/profiles/xxx.jpg
     */
    @Value("${s3.env-prefix:}")
    private String envPrefix;

    @Value("${reserve.storage.store-cover-variants.enabled:false}")
    private boolean storeCoverVariantsEnabled;

    private final ChatImageCiphertextCache chatImageCache = new ChatImageCiphertextCache();
    private final ChatImageCiphertextCache reviewThumbnailCache =
            new ChatImageCiphertextCache(4L * 1024 * 1024, 128, Duration.ofMinutes(2), System::nanoTime);
    private final ChatImageCiphertextCache reviewDisplayCache =
            new ChatImageCiphertextCache(8L * 1024 * 1024, 128, Duration.ofMinutes(15), System::nanoTime);
    private final ChatImageCiphertextCache publicFeedImageCache =
            new ChatImageCiphertextCache(8L * 1024 * 1024, 64, Duration.ofMinutes(2), System::nanoTime);
    private final ChatImageCiphertextCache feedThumbnailCache =
            new ChatImageCiphertextCache(8L * 1024 * 1024, 128, Duration.ofMinutes(15), System::nanoTime);
    private Counter chatImageOriginRequests;
    private DistributionSummary chatImageOriginBytes;

    private S3TransferMetrics originalUploads;
    private S3TransferMetrics thumbnailUploads;
    private S3TransferMetrics storageDownloads;

    private record S3TransferMetrics(Counter requests, DistributionSummary bytes) {
        static S3TransferMetrics register(MeterRegistry registry, String operation, String variant) {
            return new S3TransferMetrics(registry.counter("reserve.storage.s3.requests", "operation", operation, "variant", variant),
                    registry.summary("reserve.storage.s3.bytes", "operation", operation, "variant", variant));
        }
    }

    @Autowired
    void bindMetrics(MeterRegistry registry) {
        chatImageCache.bindMetrics(registry);
        publicFeedImageCache.bindMetrics(registry, "reserve.feed.image.cache");
        chatImageOriginRequests = registry.counter("reserve.chat.image.s3.requests");
        chatImageOriginBytes = registry.summary("reserve.chat.image.s3.bytes");
        originalUploads = S3TransferMetrics.register(registry, "put", "original");
        thumbnailUploads = S3TransferMetrics.register(registry, "put", "thumbnail");
        storageDownloads = S3TransferMetrics.register(registry, "get", "all");
    }

    private S3Client s3Client;
    private S3Presigner s3Presigner;

    @Autowired
    private LocalFeedImageStore localFeedImages;

    @PostConstruct
    public void init() {
        StaticCredentialsProvider credentials = StaticCredentialsProvider.create(
                AwsBasicCredentials.create(accessKey, secretKey));
        Region awsRegion = Region.of(region);
        this.s3Client = S3Client.builder().region(awsRegion).credentialsProvider(credentials)
                .overrideConfiguration(config -> config.apiCallAttemptTimeout(Duration.ofSeconds(30))
                        .apiCallTimeout(Duration.ofSeconds(60)))
                .build();
        this.s3Presigner = S3Presigner.builder().region(awsRegion).credentialsProvider(credentials).build();
    }

    @PreDestroy
    void closeClients() {
        try {
            if (s3Presigner != null) s3Presigner.close();
        } finally {
            if (s3Client != null) s3Client.close();
        }
    }

    /**
     * S3에 파일 업로드 후 S3 key 반환 (URL이 아닌 key)
     * - Public 파일: getPublicUrl(key) 로 CloudFront URL 생성
     * - Private 파일: getPresignedUrl(key, minutes) 로 임시 URL 생성
     */
    public String storeFile(MultipartFile file, String prefixPath) {
        return storeFile(file, prefixPath, false);
    }

    public String stageStoreImage(MultipartFile file, String prefix) {
        if (!FileStoragePaths.isStoreImagePrefix(prefix) || file == null || file.isEmpty()) {
            throw FileException.invalid("올바른 가게 사진이 아니에요.");
        }
        return storeFile(file, prefix, true);
    }

    public String stageBanner(MultipartFile file, Long ownerId, Long storeId) {
        if (ownerId == null || ownerId <= 0 || storeId == null || storeId <= 0 || file == null || file.isEmpty()) {
            throw FileException.invalid("올바른 배너 사진이 아니에요.");
        }
        return storeFile(file, FileStoragePaths.advertisement(ownerId, storeId), true);
    }

    public String stageBusinessLicense(MultipartFile file, Long memberId) {
        if (memberId == null || memberId <= 0 || file == null || file.isEmpty()) {
            throw FileException.invalid("올바른 사업자 등록증 사진이 아니에요.");
        }
        return storeFile(file, FileStoragePaths.business(memberId), true);
    }

    public String stageProfileImage(MultipartFile file, String prefixPath) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/(feed/)?profiles")) {
            throw FileException.invalid("올바른 프로필 사진 경로가 아니에요.");
        }
        return storeFile(file, prefixPath, true);
    }

    private String storeFile(MultipartFile file, String prefixPath, boolean staged) {
        if (file == null || file.isEmpty()) return null;
        ImageFileValidator.ValidatedImage image = FileStoragePaths.isBusinessLicensePrefix(prefixPath)
                ? ImageFileValidator.inspect(file) : ImageFileValidator.inspectPublic(file);
        StoreCoverVariants variants = storeCoverVariantsEnabled && FileStoragePaths.isStoreThumbnailPrefix(prefixPath)
                ? storeCoverVariants(image) : null;
        String fullPrefix = (envPrefix == null || envPrefix.isEmpty()) ? prefixPath : envPrefix + "/" + prefixPath;
        String stem = fullPrefix + "/" + UUID.randomUUID();
        String originalKey = stem + image.extension();
        String key = variants == null ? originalKey : putStoreCoverVariants(stem, image.extension(), variants, staged);
        if (staged && key.equals(originalKey)) uploadRecovery.reserveUpload(key);
        try {
            var cacheControl = prefixPath.matches("users/\\d+/(businesses|profiles|feed/profiles)") ? "no-store" : PUBLIC_IMAGE_CACHE;
            putImage(key, image.bytes(), image.contentType(), cacheControl, originalUploads);
            if (!staged) registerRollbackCleanup(key);
            log.info("S3 upload success: {}", key);
            return key;
        } catch (RuntimeException exception) {
            if (!key.equals(originalKey)) discardFailedCover(key, staged);
            log.error("S3 upload failed: errorType={}", exception.getClass().getSimpleName());
            throw FileException.uploadFailed();
        }
    }

    private String putStoreCoverVariants(String stem, String extension, StoreCoverVariants variants, boolean staged) {
        String key = stem + FileStoragePaths.STORE_COVER_MARKER + extension;
        if (staged) uploadRecovery.reserveUpload(key);
        try {
            putStoreCoverVariant(key, StoreCoverVariants.COMPACT_SIDE, variants.compact());
            putStoreCoverVariant(key, StoreCoverVariants.CARD_SIDE, variants.card());
            return key;
        } catch (RuntimeException failure) {
            discardFailedCover(key, staged);
            // 두 축소본을 모두 저장할 수 있을 때만 원본 키에 크기 표기를 붙인다.
            log.warn("Store cover variants unavailable: errorType={}", failure.getClass().getSimpleName());
            return stem + extension;
        }
    }

    private void discardFailedCover(String key, boolean staged) {
        try {
            deleteFileRequired(key);
            // 관리 경계 밖의 경로는 삭제가 생략되므로 회수 예약을 유지해요.
            if (staged && key.equals(resolveManagedKey(key)) && FileStoragePaths.storeCompactCoverKey(key) != null) {
                uploadRecovery.forgetDeletedUpload(key);
            }
        } catch (RuntimeException failure) {
            log.warn("Store cover cleanup incomplete: errorType={}", failure.getClass().getSimpleName());
        }
    }

    private StoreCoverVariants storeCoverVariants(ImageFileValidator.ValidatedImage image) {
        try { return StoreCoverVariants.from(image); }
        catch (FileException busy) {
            if (busy.getStatus() == HttpStatus.TOO_MANY_REQUESTS) return null;
            throw busy;
        } catch (IllegalArgumentException unavailable) {
            return null;
        }
    }

    private void putStoreCoverVariant(String originalKey, int side, byte[] bytes) {
        var key = FileStoragePaths.storeCoverVariantKey(originalKey, side);
        putImage(key, bytes, StoreCoverVariants.contentType(bytes), PUBLIC_IMAGE_CACHE, thumbnailUploads);
    }

    private void putImage(String key, byte[] bytes, String contentType, String cacheControl, S3TransferMetrics metrics) {
        PutObjectRequest request = PutObjectRequest.builder().bucket(bucket).key(key).contentType(contentType)
                .contentLength((long) bytes.length).cacheControl(cacheControl).build();
        putObject(request, bytes, metrics);
    }

    /** 대화 사진 암호문 전용. 일반 이미지 업로드/공개 URL 경로와 섞지 않는다. */
    public String storeEncryptedChatImage(byte[] encrypted, String prefixPath) {
        return storeEncryptedChatImage(encrypted, null, prefixPath);
    }

    public String storeEncryptedChatImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeEncryptedChatImage(encrypted, thumbnail, prefixPath, false);
    }

    public String stageEncryptedChatImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeEncryptedChatImage(encrypted, thumbnail, prefixPath, true);
    }

    private String storeEncryptedChatImage(byte[] encrypted, byte[] thumbnail, String prefixPath, boolean staged) {
        if (encrypted == null || encrypted.length == 0
                || encrypted.length > ImageFileValidator.MAX_FILE_BYTES + 28
                || (thumbnail != null && (thumbnail.length < 28 || thumbnail.length > CHAT_THUMB_MAX_BYTES))
                || prefixPath == null || !prefixPath.matches("users/\\d+/chat/\\d+")) {
            throw FileException.invalid("올바른 대화 사진이 아니에요.");
        }
        return storeChatAttachment(encrypted, thumbnail, prefixPath, staged);
    }

    public String storeEncryptedChatDocument(byte[] encrypted, String prefixPath) {
        return storeEncryptedChatDocument(encrypted, prefixPath, false);
    }

    public String stageEncryptedChatDocument(byte[] encrypted, String prefixPath) {
        return storeEncryptedChatDocument(encrypted, prefixPath, true);
    }

    private String storeEncryptedChatDocument(byte[] encrypted, String prefixPath, boolean staged) {
        if (encrypted == null || encrypted.length <= 28 || encrypted.length > ChatDocumentValidator.MAX_BYTES + 28
                || !isChatDocumentPrefix(prefixPath)) {
            throw FileException.invalid("올바른 대화 첨부 파일이 아니에요.");
        }
        String key = storeChatAttachment(encrypted, null, prefixPath, staged);
        chatImageCache.rememberUpload(key, encrypted);
        return key;
    }

    private String storeChatAttachment(byte[] encrypted, byte[] thumbnail, String prefixPath, boolean staged) {
        String key = withEnvironmentPrefix(prefixPath) + "/" + UUID.randomUUID()
                + (thumbnail == null ? ".bin" : CHAT_VARIANT_MARKER);
        if (staged) uploadRecovery.reserveUpload(key);
        try {
            if (thumbnail != null) putEncryptedMedia(chatThumbnailKey(key), thumbnail, thumbnailUploads);
            putEncryptedMedia(key, encrypted);
            if (!staged) registerRollbackCleanup(key);
            return key;
        } catch (RuntimeException exception) {
            deleteFile(key);
            log.error("Chat attachment upload failed: errorType={}", exception.getClass().getSimpleName());
            throw FileException.uploadFailed();
        }
    }

    private void putEncryptedMedia(String key, byte[] encrypted) {
        putEncryptedMedia(key, encrypted, originalUploads);
    }

    private void putEncryptedMedia(String key, byte[] encrypted, S3TransferMetrics metrics) {
        PutObjectRequest request = PutObjectRequest.builder().bucket(bucket).key(key)
                .contentType("application/octet-stream").cacheControl("no-store")
                .contentLength((long) encrypted.length).build();
        putObject(request, encrypted, metrics);
    }

    private void putObject(PutObjectRequest request, byte[] bytes, S3TransferMetrics metrics) {
        s3Client.putObject(request, RequestBody.fromBytes(bytes));
        recordTransfer(metrics, bytes.length);
    }

    private static void recordTransfer(S3TransferMetrics metrics, int length) {
        if (metrics == null) return;
        metrics.requests().increment();
        metrics.bytes().record(length);
    }

    /** 객체를 읽기 전에 현재 환경·발신자·방 경계를 검증하고, 8 MiB + GCM overhead에서 중단한다. */
    public byte[] readEncryptedChatImage(String key, String prefixPath) {
        requireChatImageKey(key, prefixPath);
        return chatImageCache.read(key, () -> readChatImageOrigin(key, (int) ImageFileValidator.MAX_FILE_BYTES + 28, null));
    }

    public byte[] readEncryptedChatThumbnail(String key, String prefixPath, Supplier<byte[]> fromLegacy) {
        requireChatImageKey(key, prefixPath);
        String companion = chatThumbnailKey(key);
        if (companion == null) return chatImageCache.read(key + "#thumbnail", fromLegacy);
        return chatImageCache.read(companion, () -> readChatImageOrigin(companion, CHAT_THUMB_MAX_BYTES, fromLegacy));
    }

    public byte[] readEncryptedChatDocument(String key, String prefixPath) {
        if (!isChatDocumentPrefix(prefixPath) || !isManagedFileUnderPrefix(key, prefixPath)) {
            throw FileException.invalid("올바른 대화 첨부 파일이 아니에요.");
        }
        return chatImageCache.read(key, () -> readChatImageOrigin(key, ChatDocumentValidator.MAX_BYTES + 28, null));
    }

    private static boolean isChatDocumentPrefix(String prefixPath) {
        return prefixPath != null && prefixPath.matches("users/\\d+/chat/\\d+/documents");
    }

    private void requireChatImageKey(String key, String prefixPath) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/chat/\\d+") || !isManagedFileUnderPrefix(key, prefixPath)) {
            throw FileException.invalid("올바른 대화 사진이 아니에요.");
        }
    }

    private static String chatThumbnailKey(String key) {
        return CHAT_VARIANT_KEY.matcher(key).matches()
                ? key.substring(0, key.length() - CHAT_VARIANT_MARKER.length()) + CHAT_THUMB_SUFFIX : null;
    }

    private byte[] readChatImageOrigin(String key, int limit, Supplier<byte[]> ifMissing) {
        if (chatImageOriginRequests != null) chatImageOriginRequests.increment();
        try (var stream = s3Client.getObject(GetObjectRequest.builder().bucket(bucket).key(key).build())) {
            if (stream.response().contentLength() != null && stream.response().contentLength() > limit) {
                stream.abort();
                throw FileException.invalid("첨부 파일 크기가 허용 범위를 초과했어요.");
            }
            byte[] bytes = stream.readNBytes(limit + 1);
            if (bytes.length > limit) {
                stream.abort(); // close만 호출하면 HTTP 클라이언트가 남은 대용량 본문을 drain할 수 있다.
                throw FileException.invalid("첨부 파일 크기가 허용 범위를 초과했어요.");
            }
            if (chatImageOriginBytes != null) chatImageOriginBytes.record(bytes.length);
            recordTransfer(storageDownloads, bytes.length);
            return bytes;
        } catch (S3Exception failure) {
            if (failure.statusCode() == 404 && ifMissing != null) return ifMissing.get();
            throw chatImageReadFailed(failure);
        } catch (IOException | software.amazon.awssdk.core.exception.SdkException exception) {
            throw chatImageReadFailed(exception);
        }
    }

    private static FileException chatImageReadFailed(Exception exception) {
        log.error("Chat attachment read failed: errorType={}", exception.getClass().getSimpleName());
        return new FileException("첨부 파일을 불러오지 못했어요.");
    }

    /** 피드 암호문 전용. 기존 공개 사진·채팅 사진의 키와 저장 관문은 사용하지 않는다. */
    public String storeEncryptedFeedImage(byte[] encrypted, String prefixPath) {
        return storeEncryptedFeedImage(encrypted, null, prefixPath);
    }

    public String storeEncryptedFeedImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeFeedMedia(encrypted, thumbnail, prefixPath, false);
    }

    public String stageEncryptedFeedImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeFeedMedia(encrypted, thumbnail, prefixPath, true);
    }

    private String storeFeedMedia(byte[] encrypted, byte[] thumbnail, String prefixPath, boolean staged) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/feed/images")) {
            throw FileException.invalid("올바른 피드 사진이 아니에요.");
        }
        return storeEncryptedMedia(encrypted, thumbnail, prefixPath, staged);
    }

    public String storeEncryptedReviewImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeReviewMedia(encrypted, thumbnail, prefixPath, false);
    }

    public String stageEncryptedReviewImage(byte[] encrypted, byte[] thumbnail, String prefixPath) {
        return storeReviewMedia(encrypted, thumbnail, prefixPath, true);
    }

    private String storeReviewMedia(byte[] encrypted, byte[] thumbnail, String prefixPath, boolean staged) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/reviews/images") || !validEncryptedImage(encrypted)
                || thumbnail == null || thumbnail.length < 28 || thumbnail.length > REVIEW_THUMB_MAX_BYTES) {
            throw FileException.invalid("올바른 리뷰 사진이 아니에요.");
        }
        return storeEncryptedMedia(encrypted, thumbnail, prefixPath, staged);
    }

    private static boolean validEncryptedImage(byte[] encrypted) {
        return encrypted != null && encrypted.length >= 28 && encrypted.length <= ImageFileValidator.MAX_FILE_BYTES + 28;
    }

    private String storeEncryptedMedia(byte[] encrypted, byte[] thumbnail, String prefixPath, boolean staged) {
        if (thumbnail != null && (!validEncryptedImage(encrypted) || thumbnail.length < 28 || thumbnail.length > REVIEW_THUMB_MAX_BYTES)) {
            throw FileException.invalid("올바른 축소 사진이 아니에요.");
        }
        if (!validEncryptedImage(encrypted)) throw FileException.invalid("올바른 사진이 아니에요.");
        if (localFeedImages != null && localFeedImages.isEnabled()) {
            if (staged) return localFeedImages.store(encrypted, prefixPath, thumbnail, uploadRecovery::reserveUpload);
            String key = thumbnail == null ? localFeedImages.store(encrypted, prefixPath)
                    : localFeedImages.store(encrypted, prefixPath, thumbnail);
            registerRollbackCleanup(key);
            return key;
        }
        String key = withEnvironmentPrefix(prefixPath) + "/" + UUID.randomUUID()
                + (thumbnail == null ? ".bin" : FileStoragePaths.ENCRYPTED_IMAGE_WITH_THUMBNAIL);
        if (staged) uploadRecovery.reserveUpload(key);
        try {
            if (thumbnail != null) putEncryptedMedia(FileStoragePaths.encryptedImageThumbnailKey(key), thumbnail, thumbnailUploads);
            putEncryptedMedia(key, encrypted);
            if (!staged) registerRollbackCleanup(key);
            return key;
        } catch (RuntimeException exception) {
            if (thumbnail != null) deleteFile(key);
            log.error("Encrypted image upload failed: errorType={}", exception.getClass().getSimpleName());
            throw FileException.uploadFailed();
        }
    }

    public byte[] readEncryptedFeedImage(String key, String prefixPath) {
        requireFeedImageKey(key, prefixPath);
        return readEncryptedMedia(key, prefixPath);
    }

    public byte[] readPublicFeedImage(String key, String prefixPath) {
        requireFeedImageKey(key, prefixPath);
        if (LocalFeedImageStore.isLocalKey(key)) return readEncryptedMedia(key, prefixPath);
        return publicFeedImageCache.read(key, () -> readEncryptedMedia(key, prefixPath), 512 * 1024);
    }

    public byte[] readEncryptedFeedThumbnail(String key, String prefixPath, Supplier<byte[]> fromOriginal) {
        requireFeedImageKey(key, prefixPath);
        String thumbnail = FileStoragePaths.encryptedImageThumbnailKey(key);
        return feedThumbnailCache.read(key, () -> thumbnail == null ? fromOriginal.get()
                : readEncryptedMedia(thumbnail, prefixPath, REVIEW_THUMB_MAX_BYTES, fromOriginal), REVIEW_THUMB_MAX_BYTES);
    }

    private void requireFeedImageKey(String key, String prefixPath) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/feed/images")
                || !isManagedFileUnderPrefix(key, prefixPath)) {
            throw FileException.invalid("올바른 피드 사진이 아니에요.");
        }
    }

    public byte[] readEncryptedReviewImage(String key, String prefixPath) {
        requireReviewImageKey(key, prefixPath);
        return readEncryptedMedia(key, prefixPath);
    }

    public byte[] readEncryptedReviewThumbnail(String key, String prefixPath, Supplier<byte[]> fromLegacy) {
        requireReviewImageKey(key, prefixPath);
        String thumbnail = FileStoragePaths.encryptedImageThumbnailKey(key);
        if (thumbnail == null) return reviewThumbnailCache.read(key + "#thumbnail", fromLegacy);
        return reviewThumbnailCache.read(thumbnail, () -> readEncryptedMedia(thumbnail, prefixPath, REVIEW_THUMB_MAX_BYTES, fromLegacy));
    }

    public byte[] readEncryptedReviewDisplay(String key, String prefixPath, Supplier<byte[]> createDisplay) {
        requireReviewImageKey(key, prefixPath);
        return reviewDisplayCache.read(key, createDisplay);
    }

    public byte[] readBusinessLicense(String key, Long memberId) {
        String objectKey = resolveManagedKey(key);
        String prefix = memberId == null ? null : FileStoragePaths.business(memberId);
        if (objectKey == null || prefix == null || !objectKey.startsWith(withEnvironmentPrefix(prefix) + "/")) {
            throw FileException.invalid("사업자등록증 경로를 확인할 수 없어요.");
        }
        return readEncryptedMedia(objectKey, prefix, (int) ImageFileValidator.MAX_FILE_BYTES, null);
    }

    private void requireReviewImageKey(String key, String prefixPath) {
        if (prefixPath == null || !prefixPath.matches("users/\\d+/reviews/images") || !isManagedFileUnderPrefix(key, prefixPath)) {
            throw FileException.invalid("올바른 리뷰 사진이 아니에요.");
        }
    }

    private byte[] readEncryptedMedia(String key, String prefixPath) {
        return readEncryptedMedia(key, prefixPath, (int) ImageFileValidator.MAX_FILE_BYTES + 28, null);
    }

    private byte[] readEncryptedMedia(String key, String prefixPath, int limit, Supplier<byte[]> ifMissing) {
        if (LocalFeedImageStore.isLocalKey(key)) return localFeedImages.read(key, prefixPath, limit, ifMissing);
        try (var stream = s3Client.getObject(GetObjectRequest.builder().bucket(bucket).key(key).build())) {
            if (stream.response().contentLength() != null && stream.response().contentLength() > limit) {
                stream.abort(); throw FileException.invalid("사진 크기가 허용 범위를 초과했어요.");
            }
            byte[] bytes = stream.readNBytes(limit + 1);
            if (bytes.length > limit) { stream.abort(); throw FileException.invalid("사진 크기가 허용 범위를 초과했어요."); }
            recordTransfer(storageDownloads, bytes.length);
            return bytes;
        } catch (S3Exception failure) {
            if (failure.statusCode() == 404 && ifMissing != null) return ifMissing.get();
            throw encryptedImageReadFailed(failure);
        } catch (IOException | software.amazon.awssdk.core.exception.SdkException exception) {
            throw encryptedImageReadFailed(exception);
        }
    }

    private static FileException encryptedImageReadFailed(Exception exception) {
        log.error("Encrypted image read failed: errorType={}", exception.getClass().getSimpleName());
        return new FileException("사진을 불러오지 못했어요.");
    }

    /**
     * S3 업로드는 DB 트랜잭션에 참여하지 않으므로, 현재 트랜잭션이 롤백되면 방금 만든 객체를 보상 삭제한다.
     *
     * <p>상세 이미지 병렬 업로드처럼 다른 스레드에서 업로드한 경우에는 그 스레드에 트랜잭션 문맥이 없다.
     * 호출측이 결과를 join한 뒤 이 메서드를 다시 호출하면 바깥 트랜잭션에 cleanup을 등록할 수 있다.
     */
    public void registerRollbackCleanup(String fileUrlOrKey) {
        if (fileUrlOrKey == null || fileUrlOrKey.isBlank()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }

        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == TransactionSynchronization.STATUS_COMMITTED) return;
                try {
                    deleteFileRequired(fileUrlOrKey);
                } catch (RuntimeException e) {
                    log.error("S3 rollback cleanup failed: errorType={}", e.getClass().getSimpleName());
                }
            }
        });
    }

    /**
     * 업로드 전에 검증된 이미지의 원본 너비/높이를 읽는다.
     * 스토어/상세 이미지 업로드 시 원본 비율을 미리 저장해두면 프론트 스켈레톤이 그 비율대로 미리 그려져 CLS를 줄일 수 있다.
     * 비어 있는 선택 입력은 null이고, 변조·손상·과대 이미지는 ImageFileValidator가 업로드 전에 거부한다.
     */
    public int[] readImageDimensions(MultipartFile file) {
        if (file == null || file.isEmpty()) return null;
        return ImageFileValidator.readDimensions(file);
    }

    /** Public 파일용 CloudFront URL 생성 (프로필, 가게 이미지 등) */
    public String getPublicUrl(String key) {
        if (key == null) return null;
        return HTTPS_PREFIX + cloudfrontDomain + "/" + key;
    }

    /**
     * Private 파일용 Pre-signed URL 생성 (사업자 등록증 등)
     * expirationMinutes 이후 자동 만료
     */
    public String getPresignedUrl(String key, int expirationMinutes) {
        if (key == null || key.isEmpty()) return null;
        GetObjectPresignRequest presignRequest = GetObjectPresignRequest.builder()
                .signatureDuration(Duration.ofMinutes(expirationMinutes))
                .getObjectRequest(r -> r.bucket(bucket).key(key))
                .build();
        String url = s3Presigner.presignGetObject(presignRequest).url().toString();
        log.info("Pre-signed URL generated: key={}, expires={}min", key, expirationMinutes);
        return url;
    }

    /**
     * S3에서 파일 삭제
     * - CloudFront URL: key 추출 후 삭제 (기존 데이터 호환)
     * - S3 key: 바로 삭제
     * - 외부 URL (소셜 로그인 이미지 등): 자동 스킵
     */
    public void deleteFile(String fileUrlOrKey) {
        if (fileUrlOrKey == null || fileUrlOrKey.isEmpty()) return;
        try {
            deleteFileRequired(fileUrlOrKey);
        } catch (Exception e) {
            log.error("S3 delete failed: errorType={}", e.getClass().getSimpleName());
        }
    }

    /**
     * 재시도 가능한 삭제함 전용 경로. 실패를 삼키지 않아 호출측이 FAILED 상태로 남길 수 있게 한다.
     * 외부 소셜 프로필 URL은 관리 대상이 아니므로 성공적인 no-op으로 취급한다.
     */
    public void deleteFileRequired(String fileUrlOrKey) {
        if (fileUrlOrKey == null || fileUrlOrKey.isEmpty()) return;

        if (LocalFeedImageStore.isLocalKey(fileUrlOrKey)) {
            if (localFeedImages == null || !localFeedImages.isEnabled()) {
                throw new FileException("로컬 피드 사진 저장소를 사용할 수 없어요.");
            }
            String thumbnail = FileStoragePaths.encryptedImageThumbnailKey(fileUrlOrKey);
            try {
                if (thumbnail != null) localFeedImages.delete(thumbnail);
                localFeedImages.delete(fileUrlOrKey);
            } finally {
                if (thumbnail != null) reviewThumbnailCache.invalidate(thumbnail);
                reviewThumbnailCache.invalidate(fileUrlOrKey + "#thumbnail");
                reviewDisplayCache.invalidate(fileUrlOrKey);
                feedThumbnailCache.invalidate(fileUrlOrKey);
            }
            return;
        }

        String key = resolveManagedKey(fileUrlOrKey);
        if (key == null) {
            log.warn("S3 delete skipped: target is outside the managed environment boundary");
            return;
        }

        String thumbnail = chatThumbnailKey(key);
        if (thumbnail != null) deleteObject(thumbnail);
        String encryptedThumbnail = FileStoragePaths.encryptedImageThumbnailKey(key);
        chatImageCache.invalidate(key + "#thumbnail");
        try {
            if (encryptedThumbnail != null) deleteObject(encryptedThumbnail);
            String compact = FileStoragePaths.storeCompactCoverKey(key);
            if (compact != null) {
                deleteObject(compact);
                deleteObject(FileStoragePaths.storeCoverVariantKey(key, StoreCoverVariants.CARD_SIDE));
            }
            deleteObject(key);
        } finally {
            chatImageCache.invalidate(key + "#thumbnail");
            if (encryptedThumbnail != null) reviewThumbnailCache.invalidate(encryptedThumbnail);
            reviewThumbnailCache.invalidate(key + "#thumbnail");
            reviewDisplayCache.invalidate(key);
            feedThumbnailCache.invalidate(key);
        }
        log.info("S3 delete success");
    }

    private void deleteObject(String key) {
        chatImageCache.invalidate(key);
        publicFeedImageCache.invalidate(key);
        try {
            s3Client.deleteObject(DeleteObjectRequest.builder().bucket(bucket).key(key).build());
        } catch (S3Exception failure) {
            // 사라진 파생본은 건너뛰되, 버킷 자체의 404로 원본 삭제를 완료 처리하지 않는다.
            boolean missingKey = failure instanceof NoSuchKeyException
                    || failure.awsErrorDetails() != null && "NoSuchKey".equals(failure.awsErrorDetails().errorCode());
            if (failure.statusCode() != 404 || !missingKey) throw failure;
        } finally {
            chatImageCache.invalidate(key);
            publicFeedImageCache.invalidate(key);
            reviewThumbnailCache.invalidate(key);
        }
    }

    /**
     * URL 또는 key가 현재 환경의 특정 저장 경로 아래에 있는지 확인한다.
     *
     * <p>가게 수정처럼 클라이언트가 기존 이미지 URL을 다시 보내는 경로는 단순히
     * "우리 CloudFront URL인가"만 확인하면 안 된다. 호출측이 소유자·가게 ID로 만든
     * {@link kr.it.reserve.file.util.FileStoragePaths} prefix를 넘겨 같은 리소스 경계까지 확인한다.
     */
    public boolean isManagedFileUnderPrefix(String fileUrlOrKey, String expectedPrefix) {
        if (LocalFeedImageStore.isLocalKey(fileUrlOrKey)) {
            return localFeedImages != null && localFeedImages.underPrefix(fileUrlOrKey, expectedPrefix);
        }
        String key = resolveManagedKey(fileUrlOrKey);
        String scopedPrefix = withEnvironmentPrefix(expectedPrefix);
        return key != null
                && scopedPrefix != null
                && key.startsWith(scopedPrefix + "/");
    }

    /** 현재 환경에서 이 서비스가 만든 URL/key만 canonical S3 key로 바꾼다. */
    private String resolveManagedKey(String fileUrlOrKey) {
        if (fileUrlOrKey == null || fileUrlOrKey.isBlank()) return null;

        String value = fileUrlOrKey.trim();
        String key;
        if (value.regionMatches(true, 0, "http://", 0, 7)
                || value.regionMatches(true, 0, HTTPS_PREFIX, 0, 8)) {
            key = keyFromCloudfrontUrl(value);
        } else {
            if (value.contains("://")) return null;
            key = value;
        }

        if (!isSafeObjectKey(key)) return null;

        String environment = normalizedEnvironmentPrefix();
        String withoutEnvironment = key;
        if (!environment.isEmpty()) {
            String requiredPrefix = environment + "/";
            if (!key.startsWith(requiredPrefix)) return null;
            withoutEnvironment = key.substring(requiredPrefix.length());
        }

        int firstSlash = withoutEnvironment.indexOf('/');
        if (firstSlash <= 0 || !MANAGED_ROOTS.contains(withoutEnvironment.substring(0, firstSlash))) {
            return null;
        }
        return key;
    }

    private String keyFromCloudfrontUrl(String value) {
        try {
            URI uri = new URI(value);
            if (!"https".equalsIgnoreCase(uri.getScheme())
                    || uri.getUserInfo() != null
                    || uri.getPort() != -1
                    || uri.getQuery() != null
                    || uri.getFragment() != null
                    || uri.getHost() == null
                    || !uri.getHost().equalsIgnoreCase(configuredCloudfrontHost())) {
                return null;
            }
            String rawPath = uri.getRawPath();
            if (rawPath == null || rawPath.length() <= 1 || rawPath.charAt(0) != '/') return null;
            return rawPath.substring(1);
        } catch (Exception exception) {
            return null;
        }
    }

    private String configuredCloudfrontHost() {
        if (cloudfrontDomain == null || cloudfrontDomain.isBlank()) return "";
        try {
            String value = cloudfrontDomain.trim();
            URI uri = new URI(value.contains("://") ? value : HTTPS_PREFIX + value);
            return uri.getHost() != null ? uri.getHost() : "";
        } catch (Exception exception) {
            return "";
        }
    }

    private String withEnvironmentPrefix(String prefix) {
        if (!isSafeObjectKey(prefix)) return null;
        String environment = normalizedEnvironmentPrefix();
        return environment.isEmpty() ? prefix : environment + "/" + prefix;
    }

    private String normalizedEnvironmentPrefix() {
        if (envPrefix == null) return "";
        String value = envPrefix.trim();
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }

    private boolean isSafeObjectKey(String key) {
        if (key == null || key.isBlank()
                || key.startsWith("/")
                || key.endsWith("/")
                || key.contains("\\")
                || key.contains("//")
                || key.contains("%")
                || key.contains("?")
                || key.contains("#")) {
            return false;
        }
        for (String segment : key.split("/", -1)) {
            if (segment.isBlank() || ".".equals(segment) || "..".equals(segment)) return false;
        }
        return true;
    }
}
