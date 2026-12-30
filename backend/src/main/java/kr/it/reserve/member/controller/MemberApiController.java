package kr.it.reserve.member.controller;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter.Upload;
import kr.it.reserve.global.ratelimit.UploadRateLimit;
import kr.it.reserve.config.util.CookieUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.security.MemberRequestScope;
import kr.it.reserve.member.MemberUpdateLimit;
import kr.it.reserve.member.dto.LocationUpdateRequest;
import kr.it.reserve.member.dto.MemberResponse;
import kr.it.reserve.member.dto.MemberUpdateRequest;
import kr.it.reserve.member.dto.PasswordChangeRequest;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.service.MemberService;
import kr.it.reserve.member.service.MemberWithdrawalService;
import kr.it.reserve.lifecycle.dto.MemberWithdrawalReadiness;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

@RequiredArgsConstructor
@RestController
@RequestMapping("/api/member")
public class MemberApiController {

    private static final String MEMBER_NOT_FOUND_MESSAGE = "인증된 사용자 정보를 찾을 수 없어요.";
    private static final String UPDATE_PERMISSION_DENIED_MESSAGE = "수정 권한이 없어요.";

    private final MemberService memberService;
    private final CookieUtil cookieUtil;
    private final MemberWithdrawalService memberWithdrawalService;
    private final RateLimiter limiter;

    // 내 정보 조회 (SecurityContext의 id로 DB 조회 - 최신 정보 보장)
    @GetMapping("/me")
    public ApiResponse<MemberResponse> getCurrentMember() {
        Long memberId = SecurityUtil.getCurrentMember(MEMBER_NOT_FOUND_MESSAGE).getId();
        MemberResponse member = memberService.getMemberResponse(memberId);
        return ApiResponse.success(member, "내 정보 조회 성공");
    }

    // 내 정보 수정
    @PutMapping("/update")
    public ApiResponse<MemberResponse> updateMember(@Valid @RequestBody MemberUpdateRequest request, HttpServletRequest http) {
        Member member = limitedUpdate(http, UPDATE_PERMISSION_DENIED_MESSAGE);
        MemberResponse updated = memberService.updateMember(member.getId(), request);
        return ApiResponse.success(updated, "회원 정보가 성공적으로 수정됐어요.");
    }

    // 비밀번호 변경은 일반 프로필 수정과 분리한다. 현재 비밀번호 재인증과 전체 세션 폐기가 필수다.
    @PutMapping("/password")
    public ApiResponse<Void> changePassword(
            @Valid @RequestBody PasswordChangeRequest request,
            HttpServletResponse response) {
        Member member = SecurityUtil.getCurrentMember("비밀번호 변경 권한이 없어요.");
        memberService.changePassword(member.getId(), request);
        cookieUtil.deleteCookie(response, "access_token");
        cookieUtil.deleteCookie(response, "refresh_token");
        return ApiResponse.success(null, "비밀번호가 변경됐어요. 다시 로그인해주세요.");
    }

    // 프로필 이미지 업로드
    @UploadRateLimit(value = Upload.PROFILE, parts = "image", requireMemberScope = true)
    @PostMapping("/profile-image")
    public ApiResponse<MemberResponse> uploadProfileImage(@RequestParam("image") MultipartFile image, HttpServletRequest http) {
        Member member = limitedUpdate(http, UPDATE_PERMISSION_DENIED_MESSAGE);
        MemberResponse updated = memberService.updateProfileImage(member.getId(), image);
        return ApiResponse.success(updated, "프로필 이미지가 업데이트됐어요.");
    }

    // 프로필 이미지 삭제 (기본 이미지로 초기화)
    @DeleteMapping("/profile-image")
    public ApiResponse<MemberResponse> deleteProfileImage(HttpServletRequest http) {
        Member member = limitedUpdate(http, UPDATE_PERMISSION_DENIED_MESSAGE);
        MemberResponse updated = memberService.deleteProfileImage(member.getId());
        return ApiResponse.success(updated, "프로필 이미지가 초기화됐어요.");
    }

    // 마케팅 수신 동의 토글 (선택 동의 — 가입 후 언제든 변경 가능)
    @PatchMapping("/me/marketing-consent")
    public ApiResponse<MemberResponse> updateMarketingConsent(@RequestBody java.util.Map<String, Object> body, HttpServletRequest http) {
        Member member = limitedUpdate(http, MEMBER_NOT_FOUND_MESSAGE);
        if (!(body.get("marketingAgreed") instanceof Boolean agreed)) {
            throw new MemberException("이메일 마케팅 수신 여부를 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        MemberResponse updated = memberService.updateMarketingConsent(member.getId(), agreed);
        return ApiResponse.success(updated, agreed ? "마케팅 수신에 동의했어요." : "마케팅 수신 동의를 철회했어요.");
    }

    // 위치(위도/경도) 등록 — 거리순 가게 정렬용. Geolocation 거부/미지원 시 주소 검색 폴백으로 호출
    @PatchMapping("/me/location")
    public ApiResponse<MemberResponse> updateLocation(@Valid @RequestBody LocationUpdateRequest body, HttpServletRequest http) {
        Member member = limitedUpdate(http, MEMBER_NOT_FOUND_MESSAGE);
        MemberResponse updated = memberService.updateLocation(member.getId(), body);
        return ApiResponse.success(updated, "위치가 등록됐어요.");
    }

    private Member limitedUpdate(HttpServletRequest http, String missingMemberMessage) {
        Member member = SecurityUtil.getCurrentMember(missingMemberMessage);
        MemberRequestScope.require(http, member.getId());
        MemberUpdateLimit.require(limiter, member.getId(), IpExtractor.extract(http));
        return member;
    }

    @GetMapping("/withdrawal-readiness")
    public ApiResponse<MemberWithdrawalReadiness> getWithdrawalReadiness() {
        Member member = SecurityUtil.getCurrentMember("탈퇴 준비 상태를 확인할 권한이 없어요.");
        return ApiResponse.success(
                memberService.getWithdrawalReadiness(member.getId()).withRecoveryEnabled(memberWithdrawalService.recoveryEnabled()),
                "탈퇴 준비 상태 조회 성공");
    }

    @DeleteMapping("/delete")
    public ApiResponse<Void> deleteMember(HttpServletResponse response) {
        Member member = SecurityUtil.getCurrentMember("탈퇴 권한이 없어요.");
        memberWithdrawalService.withdraw(member, SecurityUtil.getOAuthAuthenticationAt());
        cookieUtil.deleteCookie(response, "access_token");
        cookieUtil.deleteCookie(response, "refresh_token");
        return ApiResponse.success(null, "회원 탈퇴가 완료됐어요.");
    }
}
