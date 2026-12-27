package kr.it.reserve.global.ratelimit;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Component
public final class ResourceRateLimiter {
    static final long HISTORY_MILLIS = Duration.ofDays(1).toMillis();
    static final int MAX_ACTIVE_UPLOADS = 2;
    static final long UPLOAD_LEASE_MILLIS = Duration.ofMinutes(10).toMillis();
    static final long UPLOAD_RETRY_MILLIS = Duration.ofSeconds(2).toMillis();

    enum Measure { REQUESTS, FILES, BYTES }

    record Usage(int files, long bytes) {
        long units(Measure measure) {
            return switch (measure) {
                case REQUESTS -> 1;
                case FILES -> files;
                case BYTES -> bytes;
            };
        }
    }

    record Window(Measure measure, Duration duration, long capacity, boolean sameCategory) {
        long millis() { return duration.toMillis(); }
    }

    private static final Usage REQUEST = new Usage(0, 0);
    private static final List<Window> AUTH_MAIL = List.of(requests(1, Duration.ofMinutes(1)),
            requests(3, Duration.ofHours(1)), requests(6, Duration.ofDays(1)));
    private static final List<Window> ADMIN_MAIL = List.of(requests(4, Duration.ofMinutes(1)),
            requests(20, Duration.ofHours(1)), requests(50, Duration.ofDays(1)));
    private static final List<Window> UPLOADS = List.of(
            new Window(Measure.FILES, Duration.ofDays(1), 50, false),
            new Window(Measure.BYTES, Duration.ofDays(1), 100 * 1024 * 1024, false));

    public enum Upload {
        OTHER(),
        FEED(files(8, Duration.ofMinutes(1)), files(20, Duration.ofHours(1))),
        CHAT(files(6, Duration.ofMinutes(1)), files(20, Duration.ofHours(1)), files(30, Duration.ofDays(1))),
        REVIEW(requests(5, Duration.ofMinutes(10)), requests(15, Duration.ofDays(1))),
        PROFILE(requests(2, Duration.ofMinutes(10)), requests(5, Duration.ofDays(1))),
        STORE(requests(3, Duration.ofMinutes(10)), requests(10, Duration.ofDays(1)));

        private final List<Window> windows;

        Upload(Window... limits) {
            var all = new ArrayList<>(UPLOADS);
            all.addAll(List.of(limits));
            windows = List.copyOf(all);
        }
    }

    public enum AuthEmail { SIGNUP, PASSWORD_RESET }

    public enum StoreAi {
        SAVE("답변 자료 저장", 2, 12),
        PREVIEW("AI 답변 미리보기", 6, 50);

        private final String label;
        private final List<Window> storeLimits;
        private final List<Window> memberLimits;

        StoreAi(String label, int perMinute, int perDay) {
            this.label = label;
            storeLimits = List.of(requests(perMinute, Duration.ofMinutes(1)), requests(perDay, Duration.ofDays(1)));
            memberLimits = List.of(requests(perMinute * 2, Duration.ofMinutes(1)), requests(perDay * 2, Duration.ofDays(1)));
        }
    }

    public enum BusinessRegistry {
        SEARCH("상호 조회", 6, 40),
        CHECK("사업자 등록정보 확인", 3, 15);

        private final String label;
        private final List<Window> windows;

        BusinessRegistry(String label, int perMinute, int perDay) {
            this.label = label;
            windows = List.of(requests(perMinute, Duration.ofMinutes(1)), requests(perDay, Duration.ofDays(1)));
        }
    }

    private final RedisResourceRateLimiter shared;
    private final LocalResourceRateLimiter local;
    private final LocalResourceRateLimiter localStoreAi;
    private final byte[] recipientKey;
    private final RateLimiter legacy;
    private final boolean enabled;

    @Autowired
    public ResourceRateLimiter(ObjectProvider<RedisResourceRateLimiter> shared, @Value("${jwt.secret-key}") String signingKey,
                               RateLimiter legacy, Environment environment) {
        this(shared.getIfAvailable(), Clock.systemUTC(), signingKey.getBytes(StandardCharsets.UTF_8), legacy,
                environment.getProperty("reserve.resource-limits.enabled", Boolean.class, false),
                environment.acceptsProfiles(Profiles.of("prod | blue | green"))
                        || environment.getProperty("reserve.redis.enabled", Boolean.class, false),
                environment.acceptsProfiles(Profiles.of("local & !prod & !blue & !green")));
    }

    ResourceRateLimiter(RedisResourceRateLimiter shared, Clock clock, byte[] serverKey) {
        this(shared, clock, serverKey, null, true, false, false);
    }

    private ResourceRateLimiter(RedisResourceRateLimiter shared, Clock clock, byte[] serverKey,
                                RateLimiter legacy, boolean enabled, boolean requireShared, boolean localPreview) {
        this.shared = shared;
        this.legacy = legacy;
        this.enabled = enabled;
        local = shared == null && !requireShared ? new LocalResourceRateLimiter(clock) : null;
        // 단일 로컬 앱의 자료 저장과 미리보기는 Redis 상태와 관계없이 같은 한도를 이어서 쓴다.
        localStoreAi = localPreview ? (local == null ? new LocalResourceRateLimiter(clock) : local) : null;
        // 수신 주소는 원문이나 공개 해시로 보관하지 않는다.
        recipientKey = hmac(serverKey, "reserve:resource-limits:recipient:v1");
    }

    boolean enabled() { return enabled; }

    public void authEmail(AuthEmail purpose, String email) {
        String normalized = email.strip().toLowerCase(Locale.ROOT);
        if (normalized.length() > 512) {
            throw ResourceLimitException.exceeded("이메일 발송", RateLimiter.Policy.EMAIL_SEND.refillDuration.toMillis());
        }
        String fingerprint = fingerprint(normalized);
        if (!enabled) {
            if (purpose == AuthEmail.PASSWORD_RESET) {
                requireLegacy("password-reset:email:" + fingerprint, RateLimiter.Policy.EMAIL_SEND, "이메일 발송");
            }
            return;
        }
        admit("auth:" + purpose.name() + ":" + fingerprint, purpose.name(), REQUEST, AUTH_MAIL,
                "이메일 발송", false);
    }

    public void adminMail(long adminId) {
        if (!enabled) {
            requireLegacy(Long.toString(adminId), RateLimiter.Policy.ADMIN_MAIL_SEND, "메일 발송");
            return;
        }
        admit("mail:" + adminId, "ADMIN_MAIL", REQUEST, ADMIN_MAIL, "메일 발송", false);
    }

    public void storeAi(StoreAi action, long memberId, long storeId) {
        admitStoreAi("store-ai:store:" + storeId, action, action.storeLimits);
        admitStoreAi("store-ai:member:" + memberId, action, action.memberLimits);
    }

    public void businessRegistry(BusinessRegistry action, long memberId) {
        admit("business-registry:" + memberId, action.name(), REQUEST, action.windows, action.label, false);
    }

    private void admitStoreAi(String subject, StoreAi action, List<Window> windows) {
        if (localStoreAi == null) {
            admit(subject, action.name(), REQUEST, windows, action.label, false);
            return;
        }
        long retryAfter = localStoreAi.acquire(subject, action.name(), UUID.randomUUID().toString(), REQUEST, windows, false);
        if (retryAfter > 0) throw ResourceLimitException.exceeded(action.label, retryAfter);
    }

    public Runnable upload(long memberId, Upload category, int fileCount, long bytes) {
        return upload("uploads:" + memberId, category, fileCount, bytes);
    }

    public Runnable guestUpload(String clientIp, Upload category, int fileCount, long bytes) {
        return upload("uploads:guest:" + fingerprint("ip:" + clientIp), category, fileCount, bytes);
    }

    private Runnable upload(String subject, Upload category, int fileCount, long bytes) {
        if (fileCount <= 0 || bytes <= 0) throw new IllegalArgumentException("Upload limits require at least one file");
        if (!enabled) return () -> {};
        return admit(subject, category.name(), new Usage(fileCount, bytes), category.windows,
                "파일 업로드", true);
    }

    private void requireLegacy(String key, RateLimiter.Policy policy, String operation) {
        if (!legacy.tryConsume(key, policy)) {
            throw ResourceLimitException.exceeded(operation, policy.refillDuration().toMillis());
        }
    }

    private Runnable admit(String subject, String category, Usage usage, List<Window> windows, String operation, boolean upload) {
        if (shared == null && local == null) throw ResourceLimitException.unavailable();
        String receipt = UUID.randomUUID().toString();
        long retryAfter = shared == null
                ? local.acquire(subject, category, receipt, usage, windows, upload)
                : shared.acquire(subject, category, receipt, usage, windows, upload);
        if (retryAfter > 0) throw ResourceLimitException.exceeded(operation, retryAfter);
        if (!upload) return null;
        return shared == null ? () -> local.release(subject, receipt) : () -> shared.release(subject, receipt);
    }

    private static Window requests(long count, Duration duration) {
        return new Window(Measure.REQUESTS, duration, count, true);
    }

    private static Window files(long count, Duration duration) {
        return new Window(Measure.FILES, duration, count, true);
    }

    private String fingerprint(String value) {
        return HexFormat.of().formatHex(hmac(recipientKey, value));
    }

    private static byte[] hmac(byte[] key, String value) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(value.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException("HMAC-SHA256 is required", impossible);
        }
    }
}
