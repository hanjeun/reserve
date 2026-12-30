package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.sentry.Sentry;
import jakarta.annotation.PreDestroy;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import kr.it.reserve.store.repository.StoreSearchSpecification.DistanceBand;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

import static java.nio.charset.StandardCharsets.UTF_8;

/** 검토된 로컬 가게만 주기적으로 갱신하고 검색 요청에서는 외부 조회를 하지 않는다. */
@Slf4j
@Component
@Profile("local & !prod & !blue & !green")
@ConditionalOnProperty(name = "reserve.juso.distance-review-confirmed", havingValue = "true")
class JusoDistanceIndex {
    private static final URI COORD = URI.create("https://business.juso.go.kr/addrlink/addrCoordApi.do");
    private static final int MAX_STORES = 32;
    private static final int REFRESH_HOURS = 24;
    private static final long MAX_AGE = TimeUnit.HOURS.toNanos(REFRESH_HOURS);
    private static final Set<String> LOCAL_PROFILES = Set.of("local", "common", "secret");
    private final Environment settings;
    private final StoreRepository stores;
    private final JusoAddressSearch addresses;
    private final ObjectMapper mapper;
    private final URI endpoint;
    private final JusoHttp provider = new JusoHttp(1, System::nanoTime);
    private final LongSupplier nanos;
    private final JdbcTemplate database;
    private volatile Snapshot snapshot;
    private Thread loader;
    private volatile boolean stopped;

    @Autowired
    JusoDistanceIndex(Environment settings, StoreRepository stores, JusoAddressSearch addresses, ObjectMapper mapper,
                      JdbcTemplate database) {
        this(settings, stores, addresses, mapper, COORD, System::nanoTime, database);
    }

    JusoDistanceIndex(Environment settings, StoreRepository stores, JusoAddressSearch addresses,
                      ObjectMapper mapper, URI endpoint) {
        this(settings, stores, addresses, mapper, endpoint, System::nanoTime);
    }

    JusoDistanceIndex(Environment settings, StoreRepository stores, JusoAddressSearch addresses,
                      ObjectMapper mapper, URI endpoint, LongSupplier nanos) {
        this(settings, stores, addresses, mapper, endpoint, nanos, null);
    }

    JusoDistanceIndex(Environment settings, StoreRepository stores, JusoAddressSearch addresses,
                      ObjectMapper mapper, URI endpoint, LongSupplier nanos, JdbcTemplate database) {
        this.database = database;
        this.settings = settings;
        this.stores = stores;
        this.addresses = addresses;
        this.mapper = mapper;
        this.endpoint = endpoint;
        this.nanos = nanos;
    }

    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(initialDelay = REFRESH_HOURS, fixedDelay = REFRESH_HOURS, timeUnit = TimeUnit.HOURS)
    synchronized void start() {
        if (!stopped && (loader == null || !loader.isAlive())) {
            loader = Thread.ofVirtual().name("store-distance").start(this::load);
        }
    }

    @PreDestroy
    synchronized void stop() {
        stopped = true;
        if (loader != null) loader.interrupt();
        snapshot = null;
    }

    private boolean localOnly() {
        return !stopped && settings.matchesProfiles("local")
                && Arrays.stream(settings.getActiveProfiles()).allMatch(LOCAL_PROFILES::contains)
                && "true".equals(settings.getProperty("reserve.juso.distance-review-confirmed"))
                && "127.0.0.1".equals(settings.getProperty("server.address"))
                && settings.getProperty("spring.datasource.url", "")
                        .matches("jdbc:mysql://(?:127\\.0\\.0\\.1|localhost)(?::[0-9]+)?/[a-zA-Z0-9_-]+"
                                + "(?:[?&](?:serverTimezone|connectionTimeZone|useSSL|allowPublicKeyRetrieval"
                                + "|useUnicode|characterEncoding)=[a-zA-Z0-9_/%+-]+)*")
                && settings.getProperty("spring.datasource.hikari.jdbc-url", "").isBlank()
                && settings.getProperty("spring.datasource.jndi-name", "").isBlank()
                && !settings.getProperty("JUSO_COORD_API_KEY", "").isBlank()
                && settings.getProperty("sentry.dsn", "").isBlank()
                && settings.getProperty("SENTRY_DSN", "").isBlank()
                && !Sentry.isEnabled()
                && System.getProperty("jdk.httpclient.HttpClient.log", "").isBlank()
                && settings.getProperty("jdk.httpclient.HttpClient.log", "").isBlank()
                && System.getProperty("jdk.internal.httpclient.debug", "").isBlank()
                && "BIND".equalsIgnoreCase(settings.getProperty(
                        "spring.jpa.properties.hibernate.criteria.value_handling_mode", "BIND"))
                && !settings.getProperty("spring.jpa.show-sql", Boolean.class, false)
                && !settings.getProperty("spring.jpa.properties.hibernate.show_sql", Boolean.class, false)
                && !LoggerFactory.getLogger("org.hibernate.SQL").isDebugEnabled()
                && !LoggerFactory.getLogger("org.hibernate.orm.jdbc.bind").isTraceEnabled();
    }

    private boolean databaseSafe() {
        // 바인딩만으로는 서버 쿼리 로그나 실행 이력에 값이 남는 것을 막을 수 없다.
        if (database == null) return "http".equals(endpoint.getScheme()) && "127.0.0.1".equals(endpoint.getHost());
        return Boolean.TRUE.equals(database.queryForObject("""
                SELECT @@GLOBAL.general_log = 0 AND @@GLOBAL.slow_query_log = 0 AND @@GLOBAL.performance_schema = 0
                """, Boolean.class));
    }

    void load() {
        if (stopped) return;
        try {
            long started = nanos.getAsLong();
            List<Review> approved = approvals();
            List<Entry> loaded = approved.isEmpty() || !databaseSafe() ? List.of() : readReviewedStores(approved);
            synchronized (this) {
                snapshot = !loaded.isEmpty() && !Thread.currentThread().isInterrupted()
                        && approved.equals(approvals()) && nanos.getAsLong() - started < MAX_AGE
                        ? new Snapshot(started, approved, loaded) : null;
            }
        } catch (RuntimeException ignored) {
            snapshot = null;
            // 설정·외부 응답 예외에는 원문이 들어갈 수 있다.
            log.warn("Reviewed store distance index unavailable");
        }
    }

    private List<Review> approvals() {
        if (!localOnly()) return List.of();
        List<Review> approved = Binder.get(settings)
                .bind("reserve.juso.approved-stores", Bindable.listOf(Review.class)).orElse(List.of());
        if (approved.isEmpty() || approved.size() > MAX_STORES || approved.stream().anyMatch(r -> r == null || !r.valid())
                || approved.stream().map(Review::publicId).distinct().count() != approved.size()) return List.of();
        return List.copyOf(approved);
    }

    private List<Entry> readReviewedStores(List<Review> approved) {
        List<Entry> loaded = new ArrayList<>();
        boolean failed = false;
        for (Review review : approved) {
            if (Thread.currentThread().isInterrupted() || !approved.equals(approvals())) return List.of();
            try {
                if (!eligible(review)) continue;
                var building = addresses.building(review.roadAddress(), review.zipCode());
                if (building.isEmpty() || !eligible(review)) continue;
                if (Thread.currentThread().isInterrupted() || !approved.equals(approvals())) return List.of();
                var cell = locate(building.get(), settings.getRequiredProperty("JUSO_COORD_API_KEY").strip());
                if (cell != null) loaded.add(new Entry(review, cell));
            } catch (RuntimeException ignored) {
                // 가게 한 곳의 저장소·공급자 오류로 다른 가게의 갱신까지 잃지 않는다.
                failed = true;
            }
        }
        if (failed) log.warn("Some reviewed stores could not be refreshed");
        return List.copyOf(loaded);
    }

    private boolean eligible(Review review) {
        return stores.findByPublicId(review.publicId().toString()).filter(review::matches).isPresent();
    }

    private JusoDistanceCell locate(JusoBuilding building, String key) {
        String form = "confmKey=" + URLEncoder.encode(key, UTF_8) + "&resultType=json"
                + "&admCd=" + building.admCd() + "&rnMgtSn=" + building.rnMgtSn()
                + "&udrtYn=" + building.udrtYn() + "&buldMnnm=" + building.buldMnnm()
                + "&buldSlno=" + building.buldSlno();
        return JusoDistanceCell.fromResponse(provider.request(mapper, endpoint, form), building);
    }

    List<DistanceBand> bands(double latitude, double longitude) {
        var current = snapshot;
        if (current == null) return List.of();
        if (!usable(current)) {
            synchronized (this) {
                if (snapshot == current) snapshot = null;
            }
            return List.of();
        }
        var visitor = JusoDistanceCell.visitor(latitude, longitude);
        if (visitor == null) return List.of();
        return current.entries().stream().map(entry -> {
            var review = entry.review();
            return new DistanceBand(review.publicId().toString(), review.name(), review.roadAddress(),
                    review.zipCode(), entry.cell().kilometresFrom(visitor));
        }).toList();
    }

    private boolean usable(Snapshot current) {
        try {
            return nanos.getAsLong() - current.started() < MAX_AGE && current.approved().equals(approvals()) && databaseSafe();
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private record Snapshot(long started, List<Review> approved, List<Entry> entries) {}

    private record Entry(Review review, JusoDistanceCell cell) {}

    record Review(UUID publicId, String name, String roadAddress, String zipCode) {
        boolean valid() {
            return publicId != null && name != null && !name.isBlank() && roadAddress != null && !roadAddress.isBlank()
                    && zipCode != null && zipCode.matches("[0-9]{5}");
        }

        boolean matches(Store store) {
            return store.getStatus() == StoreStatus.ACTIVE && store.getDeletedAt() == null
                    && !store.isPersonalRegistration() && store.getLatitude() == null && store.getLongitude() == null
                    && publicId.toString().equals(store.getPublicId()) && name.equals(store.getName())
                    && roadAddress.equals(store.getAddress()) && zipCode.equals(store.getZipCode());
        }

        @Override public String toString() { return "Review[redacted]"; }
    }
}
