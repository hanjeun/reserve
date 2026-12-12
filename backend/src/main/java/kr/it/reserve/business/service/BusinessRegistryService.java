package kr.it.reserve.business.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BizVerificationException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.function.LongSupplier;
import java.util.stream.Collectors;

@Service
public class BusinessRegistryService {
    private static final String NTS = "https://api.odcloud.kr/api/nts-businessman/v1";
    private static final String FTC = "https://apis.data.go.kr/1130000/MllBs_2Service/getMllBsInfo_2";
    private static final String PLACES = "https://dapi.kakao.com/v2/local/search/keyword.json";
    private static final int PAGE_SIZE = 10;
    private static final int SEARCH_CACHE_SIZE = 128;
    private static final long SEARCH_TTL_NANOS = Duration.ofMinutes(1).toNanos();
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(5);
    private static final String JSON = "application/json";

    public record Capabilities(boolean search, boolean check) {}
    public record SearchRequest(String name, String province, boolean includePlaces) {
        public SearchRequest(String name, String province) { this(name, province, false); }
    }
    public record Candidate(String businessName, String businessNumber, String region) {}
    private record SearchEntry(long started, FutureTask<List<Candidate>> result) {}
    public record CheckRequest(String businessNumber, String businessName, String openingDate, String representativeName) {}
    public enum Check { MATCHED, NOT_MATCHED, NOT_FOUND, SUSPENDED, CLOSED }

    private final HttpClient client;
    private final ObjectMapper mapper;
    private final String ntsKey;
    private final String ftcKey;
    private final String ntsUrl;
    private final String ftcUrl;
    private final String placesUrl;
    private final String placesKey;
    private final LongSupplier nanoTime;
    private final LinkedHashMap<SearchRequest, SearchEntry> searches = new LinkedHashMap<>();

    @Autowired
    public BusinessRegistryService(ObjectMapper mapper,
            @Value("${reserve.business-registry.nts-key:}") String ntsKey,
            @Value("${reserve.business-registry.ftc-key:}") String ftcKey,
            @Value("${kakao.rest-api-key:}") String placesKey) {
        this(mapper, ntsKey, ftcKey, NTS, FTC, System::nanoTime, placesKey, PLACES);
    }

    BusinessRegistryService(ObjectMapper mapper, String ntsKey, String ftcKey, String ntsUrl, String ftcUrl) {
        this(mapper, ntsKey, ftcKey, ntsUrl, ftcUrl, System::nanoTime);
    }

    BusinessRegistryService(ObjectMapper mapper, String ntsKey, String ftcKey, String ntsUrl, String ftcUrl, LongSupplier nanoTime) {
        this(mapper, ntsKey, ftcKey, ntsUrl, ftcUrl, nanoTime, "", PLACES);
    }

    BusinessRegistryService(ObjectMapper mapper, String ntsKey, String ftcKey, String ntsUrl, String ftcUrl,
            LongSupplier nanoTime, String placesKey, String placesUrl) {
        this.placesKey = strip(placesKey);
        this.placesUrl = placesUrl;
        this.mapper = mapper;
        this.nanoTime = nanoTime;
        this.ntsKey = serviceKey(ntsKey);
        this.ftcKey = serviceKey(ftcKey);
        this.ntsUrl = ntsUrl;
        this.ftcUrl = ftcUrl;
        this.client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    public Capabilities capabilities() {
        return new Capabilities(!ftcKey.isEmpty() || !placesKey.isEmpty(), !ntsKey.isEmpty());
    }

    public List<Candidate> search(SearchRequest request) {
        if (!capabilities().search()) throw unavailable();
        String name = requiredText(request.name(), 2, 100, "상호명은 2자 이상 입력해주세요.");
        String province = strip(request.province());
        if (province.length() > 30) throw new BizVerificationException("시도명을 확인해주세요.");

        // 회원별 제한을 통과한 공개 검색만 공유하고 국세청 확인은 캐시하지 않는다.
        boolean includePlaces = request.includePlaces() && !placesKey.isEmpty() && province.isEmpty();
        if (ftcKey.isEmpty() && !includePlaces) throw unavailable();
        var key = new SearchRequest(name, province, includePlaces);
        SearchEntry entry;
        synchronized (searches) {
            long now = nanoTime.getAsLong();
            while (!searches.isEmpty() && now - searches.firstEntry().getValue().started() >= SEARCH_TTL_NANOS) {
                searches.pollFirstEntry();
            }
            entry = searches.computeIfAbsent(key, ignored ->
                    new SearchEntry(now, new FutureTask<>(() -> findCandidates(key))));
            if (searches.size() > SEARCH_CACHE_SIZE) searches.pollFirstEntry();
        }
        // 같은 검색만 한 번 실행하고 다른 상호의 응답은 기다리지 않는다.
        entry.result().run();
        try {
            return entry.result().get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (ExecutionException failure) {
            synchronized (searches) {
                searches.remove(key, entry);
            }
            if (failure.getCause() instanceof Error error) throw error;
            throw unavailable();
        }
    }

    private List<Candidate> findCandidates(SearchRequest key) {
        List<Candidate> matches = ftcKey.isEmpty() ? List.of() : searchPublicRegistry(key.name(), key.province());
        if (!matches.isEmpty() || !key.includePlaces()) return matches;

        // 등록번호를 제공하지 않는 장소는 별도 후보로만 표시하고 두 기관의 결과를 추정 결합하지 않는다.
        URI endpoint = uri(placesUrl, Map.of("query", key.name(), "size", Integer.toString(PAGE_SIZE)));
        var request = HttpRequest.newBuilder(endpoint).header("Authorization", "KakaoAK " + placesKey);
        JsonNode documents = fetch(request, null).path("documents");
        if (!documents.isArray()) throw unavailable();
        var places = new java.util.LinkedHashSet<Candidate>();
        for (JsonNode doc : documents) {
            String title = doc.path("place_name").asText("").strip();
            String address = doc.path("road_address_name").asText("").strip();
            if (address.isEmpty()) address = doc.path("address_name").asText("").strip();
            if (title.isEmpty() || title.length() > 100 || address.isEmpty() || address.length() > 180) continue;
            places.add(new Candidate(title, "", address));
            if (places.size() >= PAGE_SIZE) break;
        }
        return List.copyOf(places);
    }

    private List<Candidate> searchPublicRegistry(String name, String province) {
        var params = new LinkedHashMap<>(Map.of(
                "serviceKey", ftcKey, "resultType", "json", "pageNo", "1",
                "numOfRows", Integer.toString(PAGE_SIZE), "bzmnNm", name));
        if (!province.isEmpty()) params.put("ctpvNm", province);

        JsonNode response = fetch(uri(ftcUrl, params), null);
        String code = response.path("resultCode").asText();
        if (!List.of("00", "0").contains(code)) throw unavailable();
        JsonNode items = response.path("items");
        if (items.isObject() && items.has("item")) items = items.path("item");
        if (items.isMissingNode() || items.isNull() || items.isTextual() && items.asText().isBlank()) return List.of();

        List<Candidate> candidates = new ArrayList<>();
        var numbers = new HashSet<String>();
        if (items.isObject()) {
            addCandidate(candidates, numbers, items);
        } else if (items.isArray()) {
            for (JsonNode item : items) {
                addCandidate(candidates, numbers, item);
                if (candidates.size() >= PAGE_SIZE) break;
            }
        } else {
            throw unavailable();
        }
        return List.copyOf(candidates);
    }

    private static void addCandidate(List<Candidate> candidates, HashSet<String> numbers, JsonNode row) {
        String name = row.path("bzmnNm").asText("").strip();
        String number = normalizeNumber(row.path("brno").asText(""));
        if (name.isEmpty() || name.length() > 100 || !number.matches("[0-9]{10}") || !numbers.add(number)) return;
        String region = row.path("dclrInstNm").asText("").strip();
        if (region.isEmpty()) region = row.path("ctpvNm").asText("").strip();
        candidates.add(new Candidate(name, number, region.length() <= 100 ? region : ""));
    }

    public Check check(CheckRequest request) {
        if (!capabilities().check()) throw unavailable();

        String number = normalizeNumber(request.businessNumber());
        if (!number.matches("[0-9]{10}")) throw new BizVerificationException("사업자 등록번호 10자리를 입력해주세요.");
        String name = requiredText(request.businessName(), 1, 100, "등록증의 상호명을 입력해주세요.");
        String representative = requiredText(request.representativeName(), 1, 60, "등록증의 대표자명을 입력해주세요.");
        String started = openingDate(request.openingDate());

        JsonNode status = ntsResult("status", Map.of("b_no", List.of(number)), number);
        return switch (status.path("b_stt_cd").asText()) {
            case "01" -> checkRegistration(number, name, representative, started);
            case "02" -> Check.SUSPENDED;
            case "03" -> Check.CLOSED;
            case "" -> Check.NOT_FOUND;
            default -> throw unavailable();
        };
    }

    private Check checkRegistration(String number, String name, String representative, String started) {
        var fields = Map.of("b_no", number, "b_nm", name, "start_dt", started, "p_nm", representative,
                "p_nm2", "", "corp_no", "", "b_sector", "", "b_type", "", "b_adr", "");
        JsonNode result = ntsResult("validate", Map.of("businesses", List.of(fields)), number);
        return switch (result.path("valid").asText()) {
            case "01" -> Check.MATCHED;
            case "02" -> Check.NOT_MATCHED;
            default -> throw unavailable();
        };
    }

    private JsonNode ntsResult(String operation, Map<String, ?> body, String number) {
        JsonNode root = fetch(uri(ntsUrl + "/" + operation, Map.of("serviceKey", ntsKey)), body);
        JsonNode data = root.path("data");
        if (!"OK".equals(root.path("status_code").asText()) || !data.isArray() || data.size() != 1
                || !number.equals(normalizeNumber(data.get(0).path("b_no").asText()))) {
            throw unavailable();
        }
        return data.get(0);
    }

    private JsonNode fetch(URI endpoint, Map<String, ?> body) {
        return fetch(HttpRequest.newBuilder(endpoint), body);
    }

    private JsonNode fetch(HttpRequest.Builder request, Map<String, ?> body) {
        try {
            request.header("Accept", JSON).timeout(REQUEST_TIMEOUT);
            if (body != null) {
                request.header("Content-Type", JSON).POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(body)));
            }
            HttpResponse<byte[]> response = client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200 || response.body().length > 256 * 1024) throw unavailable();
            JsonNode result = mapper.readTree(response.body());
            if (result == null || !result.isObject()) throw unavailable();
            return result;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException failure) {
            // 외부 요청 URL과 응답에는 인증키나 대표자 정보가 포함될 수 있다.
            throw unavailable();
        }
    }

    private static URI uri(String endpoint, Map<String, String> query) {
        return URI.create(endpoint + "?" + query.entrySet().stream()
                .map(entry -> entry.getKey() + "=" + URLEncoder.encode(entry.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&")));
    }

    private static String serviceKey(String configured) {
        String value = configured.strip();
        if (!value.contains("%")) return value;
        try {
            // 포털의 Encoding 키도 요청을 조립할 때 한 번만 인코딩한다.
            return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException invalidEncoding) {
            return value;
        }
    }

    private static String openingDate(String value) {
        String date = strip(value);
        try {
            LocalDate opened = LocalDate.parse(date);
            if (opened.getYear() < 1900 || opened.isAfter(ServiceTime.today())) throw invalidOpeningDate();
            return opened.format(DateTimeFormatter.BASIC_ISO_DATE);
        } catch (DateTimeParseException failure) {
            throw invalidOpeningDate();
        }
    }

    private static BizVerificationException invalidOpeningDate() {
        return new BizVerificationException("등록증의 개업일을 확인해주세요.");
    }

    private static String normalizeNumber(String value) {
        return strip(value).replace("-", "").replace(" ", "");
    }

    private static String requiredText(String value, int min, int max, String message) {
        String result = strip(value);
        if (result.length() < min || result.length() > max || result.chars().anyMatch(Character::isISOControl)) {
            throw new BizVerificationException(message);
        }
        return result;
    }

    private static String strip(String value) {
        return value == null ? "" : value.strip();
    }

    private static BizVerificationException unavailable() {
        return new BizVerificationException("지금은 공공데이터를 확인하기 어려워요. 서류로 인증을 신청할 수 있어요.",
                HttpStatus.SERVICE_UNAVAILABLE);
    }
}
