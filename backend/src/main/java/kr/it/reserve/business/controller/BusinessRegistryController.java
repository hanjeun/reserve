package kr.it.reserve.business.controller;

import kr.it.reserve.business.service.BusinessRegistryService;
import kr.it.reserve.business.service.BusinessRegistryService.Candidate;
import kr.it.reserve.business.service.BusinessRegistryService.Capabilities;
import kr.it.reserve.business.service.BusinessRegistryService.Check;
import kr.it.reserve.business.service.BusinessRegistryService.CheckRequest;
import kr.it.reserve.business.service.BusinessRegistryService.SearchRequest;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter.BusinessRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@PreAuthorize("isAuthenticated()")
@RequestMapping("/api/business-verification/registry")
@RequiredArgsConstructor
public class BusinessRegistryController {
    private final BusinessRegistryService registry;
    private final ResourceRateLimiter limits;

    @GetMapping
    public ApiResponse<Capabilities> capabilities() {
        return ApiResponse.success(registry.capabilities(), "사업자 정보 확인 설정을 조회했어요.");
    }

    @PostMapping("/search")
    public ApiResponse<List<Candidate>> search(@RequestBody SearchRequest request) {
        long memberId = SecurityUtil.getCurrentMemberId();
        if (registry.capabilities().search()) limits.businessRegistry(BusinessRegistry.SEARCH, memberId);
        return ApiResponse.success(registry.search(request), "상호를 검색했어요.");
    }

    @PostMapping("/check")
    public ApiResponse<Check> check(@RequestBody CheckRequest request) {
        long memberId = SecurityUtil.getCurrentMemberId();
        if (registry.capabilities().check()) limits.businessRegistry(BusinessRegistry.CHECK, memberId);
        return ApiResponse.success(registry.check(request), "국세청 등록 정보를 확인했어요.");
    }
}
