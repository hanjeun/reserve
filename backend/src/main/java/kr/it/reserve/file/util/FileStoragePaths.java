package kr.it.reserve.file.util;

import java.util.regex.Pattern;

/** 저장 경로는 이 클래스에서 조합해 호출부의 경로 불일치를 막는다. */
public final class FileStoragePaths {

    private static final String USER_ROOT = "users/";
    private static final String STORE_SEGMENT = "/stores/";
    private static final String STORE_KEY = "(?:\\d+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})";
    private static final String STORE_PREFIX = "users/\\d+/stores/" + STORE_KEY;
    private static final Pattern STORE_THUMBNAIL_PREFIX = Pattern.compile(STORE_PREFIX + "/thumbnails");
    private static final Pattern STORE_IMAGE_PREFIX = Pattern.compile(STORE_PREFIX + "/(?:thumbnails|images)");
    private static final Pattern STORE_COVER_KEY = Pattern.compile(
            "(?:[^/]+/)*" + STORE_PREFIX + "/thumbnails/[0-9a-f-]{36}\\.cover-v[12]\\.(?:jpg|png)");
    public static final String STORE_COVER_MARKER = ".cover-v2";

    private FileStoragePaths() {}

    // 사용자 영역

    /** 프로필 이미지: users/{memberId}/profiles */
    public static String userProfile(Long memberId) {
        return USER_ROOT + memberId + "/profiles";
    }

    /** 가게 메인(썸네일) 이미지: users/{memberId}/stores/{storeId}/thumbnails */
    public static String storeThumbnail(Long memberId, Long storeId) {
        return USER_ROOT + memberId + STORE_SEGMENT + storeId + "/thumbnails";
    }

    // 새 가게는 커밋 전에도 부여할 수 있는 서버 생성 공개 ID로 저장해요.
    public static String newStoreImage(Long memberId, java.util.UUID publicId, boolean cover) {
        if (memberId == null || memberId <= 0 || publicId == null) throw new IllegalArgumentException("Missing store photo owner");
        return USER_ROOT + memberId + STORE_SEGMENT + publicId + (cover ? "/thumbnails" : "/images");
    }

    public static boolean isStoreImagePrefix(String prefix) {
        return prefix != null && STORE_IMAGE_PREFIX.matcher(prefix).matches();
    }

    public static boolean isStoreThumbnailPrefix(String prefix) {
        return prefix != null && STORE_THUMBNAIL_PREFIX.matcher(prefix).matches();
    }

    public static String storeCoverVariantKey(String originalKey, int side) {
        if (originalKey == null || !STORE_COVER_KEY.matcher(originalKey).matches()) return null;
        return originalKey + "." + side;
    }

    public static String storeCompactCoverKey(String originalKey) {
        if (originalKey == null) return null;
        boolean legacy = originalKey.endsWith(".cover-v1.jpg") || originalKey.endsWith(".cover-v1.png");
        int side = legacy ? 256 : StoreCoverVariants.COMPACT_SIDE;
        return storeCoverVariantKey(originalKey, side);
    }

    /** 가게 상세 이미지: users/{memberId}/stores/{storeId}/images */
    public static String storeImage(Long memberId, Long storeId) {
        return USER_ROOT + memberId + STORE_SEGMENT + storeId + "/images";
    }

    /** 사업자 인증 이미지: users/{memberId}/businesses */
    public static String business(Long memberId) {
        return USER_ROOT + memberId + "/businesses";
    }

    public static boolean isBusinessLicensePrefix(String prefix) {
        return prefix != null && prefix.matches("users/\\d+/businesses");
    }

    /** 광고 배너 이미지: users/{memberId}/stores/{storeId}/advertisements */
    public static String advertisement(Long memberId, Long storeId) {
        return USER_ROOT + memberId + STORE_SEGMENT + storeId + "/advertisements";
    }

    /** 비공개 대화 사진. 공개 CDN에 보관되는 바이트도 암호문이며 조회는 인증 API만 사용한다. */
    public static String chatImage(Long memberId, Long roomId) {
        return USER_ROOT + memberId + "/chat/" + roomId;
    }

    public static String chatDocument(Long memberId, Long roomId) {
        return chatImage(memberId, roomId) + "/documents";
    }

    /** 피드 사진은 공개 CDN에도 암호문만 저장하고 전용 API에서 가시성을 확인한다. */
    public static String feedImage(Long memberId) {
        return USER_ROOT + memberId + "/feed/images";
    }

    public static String reviewImage(Long memberId) {
        return USER_ROOT + memberId + "/reviews/images";
    }

    public static final String ENCRYPTED_IMAGE_WITH_THUMBNAIL = ".with-thumb.bin";

    public static String encryptedImageThumbnailKey(String key) {
        if (key == null || !key.matches("(?:[^/]+/)*users/\\d+/(?:reviews|feed)/images/[0-9a-f-]{36}\\.with-thumb\\.bin")) return null;
        return key.substring(0, key.length() - ENCRYPTED_IMAGE_WITH_THUMBNAIL.length()) + ".thumb.bin";
    }

    /** 계정 사진과 별도로 선택한 공개 피드 프로필 이미지. */
    public static String feedProfile(Long memberId) {
        return USER_ROOT + memberId + "/feed/profiles";
    }

    public static String supportAvatar() {
        return system("chat/support");
    }

    /** 공지사항 이미지: notices/{noticeId}/images */
    public static String notice(Long noticeId) {
        return "notices/" + noticeId + "/images";
    }

    /** 시스템 기본 이미지: system/{category} (예: "system/defaults/profiles") */
    public static String system(String category) {
        return "system/" + category;
    }
}
