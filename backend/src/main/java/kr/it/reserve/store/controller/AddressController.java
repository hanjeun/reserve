package kr.it.reserve.store.controller;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.store.service.JusoAddressSearch;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.util.List;
import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/address")
@RequiredArgsConstructor
public class AddressController {

    private final RestTemplate restTemplate;
    private final RateLimiter rateLimiter;
    private final JusoAddressSearch jusoAddressSearch;

    @Value("${kakao.rest-api-key:}")
    private String kakaoRestApiKey;

    public record StoreAddressQuery(String query) {}

    @PostMapping("/store-search")
    public ApiResponse<List<JusoAddressSearch.Address>> searchStoreAddress(
            @RequestBody StoreAddressQuery request, HttpServletRequest httpRequest) {
        checkRateLimit(httpRequest);
        return ApiResponse.success(jusoAddressSearch.search(request.query()), "");
    }

    private void checkRateLimit(HttpServletRequest httpRequest) {
        String ip = IpExtractor.extract(httpRequest);
        if ((SecurityUtil.isLoggedIn() && !rateLimiter.tryConsume(
                SecurityUtil.getCurrentMemberId().toString(), RateLimiter.Policy.ADDRESS_SEARCH_MEMBER))
                || !rateLimiter.tryConsume(ip, RateLimiter.Policy.ADDRESS_SEARCH)) {
            throw new StoreException("주소 검색 요청이 너무 많아요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
    }

    @GetMapping("/search")
    public ResponseEntity<ApiResponse<Map<String, Object>>> searchAddress(
            @RequestParam String query,
            @RequestParam(defaultValue = "10") int size,
            HttpServletRequest httpRequest) {
        checkRateLimit(httpRequest);
        Map<String, Object> empty = Map.of("documents", List.of());

        if (query == null || query.trim().length() < 2) {
            return ResponseEntity.ok(ApiResponse.success(empty, "검색어가 너무 짧아요."));
        }
        // size 최대 10개 제한
        int safeSize = Math.clamp(size, 1, 10);
        if (kakaoRestApiKey == null || kakaoRestApiKey.isBlank()) {
            log.warn("KAKAO_REST_API_KEY is not configured");
            return ResponseEntity.ok(ApiResponse.success(empty, "API 키가 설정되지 않았어요."));
        }

        try {
            // fromHttpUrl은 Spring 6.2에서 deprecated — 빌드 로그의 "deprecated API" 경고 출처였다.
            // fromUriString은 http/https 검증만 빠질 뿐 동작이 같고, 여기서는 호스트가 상수라 무관하다.
            URI uri = UriComponentsBuilder
                    .fromUriString("https://dapi.kakao.com/v2/local/search/address.json")
                    .queryParam("query", query.trim())
                    .queryParam("size", safeSize)
                    .encode()
                    .build()
                    .toUri();

            HttpHeaders headers = new HttpHeaders();
            headers.set("Authorization", "KakaoAK " + kakaoRestApiKey);

            @SuppressWarnings("unchecked")
            ResponseEntity<Map> response = restTemplate.exchange(
                    uri, HttpMethod.GET, new HttpEntity<>(headers), Map.class);

            @SuppressWarnings("unchecked")
            Map<String, Object> body = response.getBody();
            return ResponseEntity.ok(ApiResponse.success(body != null ? body : empty, ""));

        } catch (Exception e) {
            log.error("Kakao address search failed: errorType={}", e.getClass().getSimpleName());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .body(ApiResponse.error("주소 검색에 실패했어요."));
        }
    }
}
