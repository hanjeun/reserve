package kr.it.reserve.search;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
public class WorkspaceSearchController {
    private final WorkspaceSearchService searches;
    private final RateLimiter limiter;

    record Request(String keyword, String scope) { }

    @PostMapping(value = "/api/search/workspace", consumes = MediaType.APPLICATION_JSON_VALUE)
    @PreAuthorize("hasAnyRole('ADMIN','BUSINESS')")
    public ApiResponse<SearchResponse> search(@RequestBody Request input, HttpServletRequest request, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        var member = SecurityUtil.getCurrentMember();
        if (!limiter.tryConsume(String.valueOf(member.getId()), RateLimiter.Policy.SEARCH_WORKSPACE_MEMBER)
                || !limiter.tryConsume(IpExtractor.extract(request), RateLimiter.Policy.SEARCH_WORKSPACE_IP)) {
            throw new BusinessException("검색 요청이 많아요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
        return ApiResponse.success(searches.search(member, input.keyword(), input.scope()), "검색 결과를 불러왔어요.");
    }
}
