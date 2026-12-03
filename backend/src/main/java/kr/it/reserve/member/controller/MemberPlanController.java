package kr.it.reserve.member.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.service.MemberPlanService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name = "reserve.business-plan.enabled", havingValue = "true")
@RestController
@RequestMapping("/api/member/plan")
@RequiredArgsConstructor
public class MemberPlanController {
    private final MemberPlanService plans;

    @GetMapping
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> get() {
        return reply(plans.get(SecurityUtil.getCurrentMemberId()), "요금제를 조회했어요.");
    }

    @PatchMapping("/badge-visibility")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> updateBadgeVisibility(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @Valid @RequestBody BadgeVisibility request) {
        return reply(plans.changeBadgeVisibility(checkedMember(expectedMember), request.visible()), "배지 공개 설정을 저장했어요.");
    }

    @PatchMapping("/badge-preference")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> updateBadgePreference(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @Valid @RequestBody BadgePreference request) {
        return reply(plans.changeBadgePreference(checkedMember(expectedMember), request.preference()), "대표 배지를 저장했어요.");
    }

    private static Long checkedMember(Long expectedMember) {
        Long member = SecurityUtil.getCurrentMemberId();
        if (!member.equals(expectedMember)) throw new BusinessException("로그인한 계정이 변경됐어요.", HttpStatus.CONFLICT);
        return member;
    }

    private static ResponseEntity<ApiResponse<MemberPlanService.Plan>> reply(MemberPlanService.Plan plan, String message) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(plan, message));
    }

    public record BadgeVisibility(@NotNull Boolean visible) {}
    public record BadgePreference(@NotNull PublicBadgePreference preference) {}
}
