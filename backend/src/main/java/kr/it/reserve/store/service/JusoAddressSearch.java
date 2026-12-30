package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.StoreException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static java.nio.charset.StandardCharsets.UTF_8;

@Service
public class JusoAddressSearch {
    private static final URI SEARCH = URI.create("https://business.juso.go.kr/addrlink/addrLinkApi.do");
    private static final int LIMIT = 10;
    private static final Set<String> INPUT_ERRORS = Set.of(
            "E0005", "E0006", "E0008", "E0009", "E0010", "E0011", "E0012", "E0013", "E0015");

    public record Address(String roadAddress, String jibunAddress, String zipCode, String buildingName) {}

    private final ObjectMapper mapper;
    private final String key;
    private final URI endpoint;
    private final JusoHttp provider = new JusoHttp(4, System::nanoTime);

    @Autowired
    public JusoAddressSearch(ObjectMapper mapper, @Value("${reserve.juso.address-api-key:}") String key) {
        this(mapper, key, SEARCH);
    }

    JusoAddressSearch(ObjectMapper mapper, String key, URI endpoint) {
        this.mapper = mapper;
        this.key = key.strip();
        this.endpoint = endpoint;
    }

    public List<Address> search(String query) {
        String keyword = query == null ? "" : query.strip();
        if (keyword.length() < 2 || keyword.length() > 80) return List.of();
        if (key.isEmpty()) {
            throw new StoreException("주소 검색을 사용할 수 없어요.", HttpStatus.SERVICE_UNAVAILABLE);
        }
        return parse(lookup(keyword));
    }

    private JsonNode lookup(String keyword) {
        String form = "confmKey=" + URLEncoder.encode(key, UTF_8)
                + "&keyword=" + URLEncoder.encode(keyword, UTF_8)
                + "&currentPage=1&countPerPage=" + LIMIT + "&resultType=json";
        return provider.request(mapper, endpoint, form);
    }

    // 건물 식별자는 클라이언트 입력을 신뢰하지 않고 확인된 도로명·우편번호로 다시 구한다.
    Optional<JusoBuilding> building(String road, String zip) {
        if (key.isBlank() || road.isBlank() || road.length() > 80) return Optional.empty();
        JsonNode results = lookup(road);
        JsonNode common = results.path("common");
        JsonNode rows = results.path("juso");
        if (!"0".equals(common.path("errorCode").asText()) || !rows.isArray()
                || rows.size() > LIMIT || !Integer.toString(rows.size()).equals(common.path("totalCount").asText())) {
            return Optional.empty();
        }
        JusoBuilding match = null;
        for (JsonNode row : rows) {
            if (!road.equals(row.path("roadAddrPart1").asText("").strip())
                    || !zip.equals(row.path("zipNo").asText(""))) continue;
            JusoBuilding candidate = JusoBuilding.from(row);
            if (!candidate.valid() || (match != null && !match.equals(candidate))) return Optional.empty();
            match = candidate;
        }
        return Optional.ofNullable(match);
    }

    private static List<Address> parse(JsonNode results) {
        JsonNode common = results.path("common");
        String code = common.path("errorCode").asText();
        if (INPUT_ERRORS.contains(code)) return List.of();
        if (!"0".equals(code)) throw unavailable();
        String total = common.path("totalCount").asText("");
        JsonNode rows = results.path("juso");
        if ("0".equals(total) && (rows.isNull() || rows.isMissingNode() || rows.isArray() && rows.isEmpty())) {
            return List.of();
        }
        if (!total.matches("[1-9][0-9]{0,8}") || !rows.isArray() || rows.isEmpty()
                || rows.size() > Integer.parseInt(total)) throw unavailable();

        var addresses = new LinkedHashSet<Address>();
        for (JsonNode row : rows) {
            String road = row.path("roadAddrPart1").asText("").strip();
            String zip = row.path("zipNo").asText("").strip();
            if (road.isEmpty() || !zip.matches("[0-9]{5}")) continue;
            addresses.add(new Address(road, row.path("jibunAddr").asText("").strip(), zip,
                    row.path("bdNm").asText("").strip()));
            if (addresses.size() == LIMIT) break;
        }
        if (addresses.isEmpty()) throw unavailable();
        return List.copyOf(addresses);
    }

    private static StoreException unavailable() {
        return new StoreException("주소 검색에 실패했어요.", HttpStatus.BAD_GATEWAY);
    }
}
