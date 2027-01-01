package kr.it.reserve.store.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter.Upload;
import kr.it.reserve.global.ratelimit.UploadRateLimit;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.lifecycle.dto.StoreClosureReadiness;
import kr.it.reserve.store.dto.StoreCreateRequest;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.dto.StoreRegionGroup;
import kr.it.reserve.store.dto.StoreStatisticsResponse;
import kr.it.reserve.store.dto.StoreUpdateRequest;
import kr.it.reserve.store.service.StoreService;
import kr.it.reserve.store.util.StorePublicAddress;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

@Slf4j
@RequiredArgsConstructor
@RestController
@RequestMapping("/api/stores")
public class StoreApiController {
    private static final String EDIT_LOGIN_REQUIRED_MESSAGE = "가게 수정을 위해 로그인이 필요해요.";

    private final StoreService storeService;

    @UploadRateLimit(value = Upload.STORE, parts = {"mainImage", "detailImages"})
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<StoreResponse> createStore(@ModelAttribute StoreCreateRequest request) {
        Member member = SecurityUtil.getCurrentMember("가게 등록을 위해 로그인이 필요해요.");

        StoreResponse store = storeService.createStore(request, member);
        return ApiResponse.success(store, "가게가 성공적으로 등록됐어요.");
    }

    // 내 가게 목록 조회
    // - validateBusinessAuth 없음: 기존 소유 가게는 역할 무관하게 볼 수 있어야 함
    //   (사업자 취소 후에도 자기 가게 확인 + 기존 예약 처리 가능해야 하므로)
    // 수정과 종료는 서비스에서 등록 유형과 소유권을 함께 검사한다.
    @GetMapping("/my")
    public ApiResponse<List<StoreResponse>> getMyStores() {
        Member member = SecurityUtil.getCurrentMember("내 가게 조회를 위해 로그인이 필요해요.");
        List<StoreResponse> stores = storeService.getMyStores(member);
        return ApiResponse.success(stores, "내 가게 목록 조회 성공");
    }

    /** 현재 공개 가게 주소의 실제 시군구·건수를 제공한다. 시도 전체 목록은 프론트가 표시한다. */
    @GetMapping("/regions")
    public ApiResponse<List<StoreRegionGroup>> getRegions() {
        return ApiResponse.success(storeService.getAvailableRegions(), "가게 지역 조회 성공");
    }

    // 전체 가게 조회 — 페이지네이션 지원
    // page, size 파라미터 있으면 Page 반환, 없으면 기존 List 반환 (하위 호환)
    @GetMapping
    public ApiResponse<?> getAllStores(
            HttpServletRequest request, HttpServletResponse response,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false, defaultValue = "rating") String sort,
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false, defaultValue = "20") int size,
            @RequestParam(required = false) String domain,
            @RequestParam(required = false) String region
    ) {
        // 이전 탭의 쿼리는 숫자로 변환하거나 오류 응답에 되돌려 주지 않는다.
        if (request.getParameterMap().keySet().stream()
                .anyMatch(key -> LOCATION_PARAMS.contains(key.toLowerCase(Locale.ROOT)))) {
            response.setHeader("Cache-Control", "no-store");
            throw new StoreException("페이지를 새로고침하고 거리순을 다시 선택해주세요.");
        }
        if (page != null) {
            Page<StoreResponse> storePage = storeService.searchStoresPaged(
                    new StoreService.SearchScope(domain, region),
                    keyword, sort, page, size, null, null);
            return ApiResponse.success(storePage, "가게 목록 조회 성공");
        }
        // 기존 클라이언트 하위 호환
        List<StoreResponse> stores = storeService.searchStores(keyword, sort, domain, region);
        return ApiResponse.success(stores, "가게 목록 조회 성공");
    }

    private static final Set<String> LOCATION_PARAMS = Set.of("lat", "lng", "lon", "latitude", "longitude");

    public record DistanceSearch(String keyword, String domain, String region,
                                 Integer page, Integer size, Double lat, Double lng) {
        @Override
        public String toString() {
            return "DistanceSearch[redacted]";
        }
    }

    @PostMapping(value = "/distance", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ApiResponse<Page<StoreResponse>> distance(
            @RequestBody DistanceSearch search, HttpServletRequest request, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        if (request.getQueryString() != null || !request.getParameterMap().isEmpty()
                || search.lat() == null || search.lng() == null
                || !Double.isFinite(search.lat()) || !Double.isFinite(search.lng())
                || Math.abs(search.lat()) > 90 || Math.abs(search.lng()) > 180) {
            throw new StoreException("위치를 확인하고 거리순을 다시 선택해주세요.");
        }
        Page<StoreResponse> stores = storeService.searchStoresPaged(
                new StoreService.SearchScope(search.domain(), search.region()),
                search.keyword(), "distance", search.page() == null ? 0 : search.page(),
                search.size() == null ? 20 : search.size(),
                Math.round(search.lat() * 1000) / 1000.0, Math.round(search.lng() * 1000) / 1000.0);
        return ApiResponse.success(stores, "가게 목록 조회 성공");
    }

    // 가게 상세 조회 (공개 API — 공개 정보만 반환)
    @GetMapping(StorePublicAddress.NUMERIC_SEGMENT)
    public ApiResponse<StoreResponse> getStore(@PathVariable Long id) {
        StoreResponse store = storeService.getStore(id);
        return ApiResponse.success(store, "가게 상세 조회 성공");
    }

    @GetMapping(StorePublicAddress.UUID_SEGMENT)
    public ApiResponse<StoreResponse> getStoreByPublicId(@PathVariable UUID publicId) {
        return ApiResponse.success(storeService.getStoreByPublicId(publicId), "가게 상세 조회 성공");
    }

    // 가게 수정용 데이터 조회 (인증 + 소유자 본인만 — 내부 운영 설정 포함)
    // 미인증 사용자가 URL을 조작해 다른 가게의 수정 데이터를 추적하는 것을 원천 차단
    @GetMapping("/{id}/edit")
    public ApiResponse<StoreResponse> getStoreForEdit(@PathVariable Long id) {
        Member member = SecurityUtil.getCurrentMember(EDIT_LOGIN_REQUIRED_MESSAGE);
        StoreResponse store = storeService.getStoreForEdit(id, member);
        return ApiResponse.success(store, "가게 수정 정보 조회 성공");
    }

    @UploadRateLimit(value = Upload.STORE, parts = {"mainImage", "detailImages"})
    @PutMapping("/{id}")
    public ApiResponse<StoreResponse> updateStore(
            @PathVariable Long id,
            @ModelAttribute StoreUpdateRequest request
    ) {
        Member member = SecurityUtil.getCurrentMember(EDIT_LOGIN_REQUIRED_MESSAGE);

        StoreResponse store = storeService.updateStore(id, request, member);
        return ApiResponse.success(store, "가게 정보가 수정됐어요.");
    }

    public ApiResponse<StoreResponse> toggleAutoApproval(Long id, boolean enabled) {
        return toggleAutoApproval(id, enabled, null);
    }

    @PatchMapping("/{id}/auto-approval")
    public ApiResponse<StoreResponse> toggleAutoApproval(
            @PathVariable Long id,
            @RequestParam boolean enabled,
            @RequestParam(required = false) Boolean expectedEnabled
    ) {
        Member member = SecurityUtil.getCurrentMember(EDIT_LOGIN_REQUIRED_MESSAGE);
        validateBusinessAuth(member);
        StoreResponse store = expectedEnabled == null ? storeService.toggleAutoApproval(id, enabled, member)
                : storeService.toggleAutoApproval(id, enabled, member, expectedEnabled);
        return ApiResponse.success(store, "자동 승인 설정이 변경됐어요.");
    }

    // 가게 삭제 전 활성 예약 수 조회 (모달 표시용)
    @GetMapping("/{id}/active-reservations-count")
    public ApiResponse<Integer> getActiveReservationsCount(@PathVariable Long id) {
        Member member = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        int count = storeService.countActiveReservations(id, member);
        return ApiResponse.success(count, "활성 예약 수 조회 성공");
    }

    @GetMapping("/{id}/closure-readiness")
    public ApiResponse<StoreClosureReadiness> getClosureReadiness(@PathVariable Long id) {
        Member member = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        return ApiResponse.success(
                storeService.getClosureReadiness(id, member),
                "영업 종료 준비 상태 조회 성공");
    }

    // 사업자 "통계 · 분석" 탭 — 기간(range=7d|30d|90d, 기본 30d) 통계 조회
    @GetMapping("/{id}/statistics")
    public ApiResponse<StoreStatisticsResponse> getStoreStatistics(
            @PathVariable Long id,
            @RequestParam(defaultValue = "30d") String range
    ) {
        Member member = SecurityUtil.getCurrentMember("통계 조회를 위해 로그인이 필요해요.");
        validateBusinessAuth(member);
        StoreStatisticsResponse stats = storeService.getStoreStatistics(id, member, range);
        return ApiResponse.success(stats, "가게 통계 조회 성공");
    }

    @GetMapping("/my/statistics")
    public ApiResponse<List<StoreStatisticsResponse.ComparisonRow>> getMyStoreComparison(@RequestParam(defaultValue = "30d") String range) {
        Member member = SecurityUtil.getCurrentMember("통계 조회를 위해 로그인이 필요해요.");
        validateBusinessAuth(member);
        return ApiResponse.success(storeService.getMyStoreComparison(member, range), "가게 비교 통계를 조회했어요.");
    }

    // 가게 영업 종료 (거래 원장은 보존하고 공개 노출만 종료)
    @DeleteMapping("/{id}")
    public ApiResponse<Void> deleteStore(@PathVariable Long id) {
        Member member = SecurityUtil.getCurrentMember("가게 영업 종료를 위해 로그인이 필요해요.");

        storeService.deleteStore(id, member);
        return ApiResponse.success(null, "가게 영업이 종료됐어요.");
    }

    private void validateBusinessAuth(Member member) {
        if (!member.isBusiness() && !member.isAdmin()) {
            throw new StoreException("사업자 권한이 있는 회원만 접근할 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }
}
