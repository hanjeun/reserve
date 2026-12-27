package kr.it.reserve.chat.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import kr.it.reserve.chat.service.StoreReplyMatcher;
import kr.it.reserve.chat.dto.ChatIntroRequest;
import kr.it.reserve.chat.dto.ChatIntroRequest.Item;
import kr.it.reserve.chat.dto.ChatIntroResponse;
import kr.it.reserve.chat.dto.StoreAiKnowledge;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 채팅 첫 안내(인사말 + 자동 문답). 채팅 자체가 로그인 기능이라 조회도 로그인 사용자만 한다.
 * 저장은 가게 사장님 본인만 — 소유 검사는 서비스가 한다.
 */
@RestController
@RequestMapping("/api/chat/intro")
@RequiredArgsConstructor
public class ChatIntroController {

    private static final String STORE_FAQ_ACCESS =
            "hasAnyRole('BUSINESS', 'ADMIN') and @memberPlanService.canPreviewStoreFaq(principal)";

    private final ChatIntroService introService;
    private final ObjectProvider<StoreReplyMatcher> semanticSearch;

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/support")
    public ResponseEntity<ApiResponse<ChatIntroResponse>> support() {
        return ResponseEntity.ok(ApiResponse.success(introService.getSupportIntro(), "고객지원 안내 조회 성공"));
    }

    @PreAuthorize("isAuthenticated()")
    @GetMapping("/stores/{storeId}")
    public ResponseEntity<ApiResponse<ChatIntroResponse>> store(@PathVariable Long storeId) {
        return ResponseEntity.ok(ApiResponse.success(introService.getStoreIntro(storeId), "가게 안내 조회 성공"));
    }

    @PreAuthorize(STORE_FAQ_ACCESS)
    @PostMapping("/stores/{storeId}/ai-preview")
    public ResponseEntity<ApiResponse<ChatIntroResponse.ReplySource>> previewStoreReply(
            @PathVariable Long storeId, @Valid @RequestBody StoreFaqQuestion request) {
        Member me = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        var preview = introService.previewStoreReply(me, storeId, request.question());
        var reply = preview.reply();
        if (!preview.candidates().isEmpty()) {
            var search = semanticSearch.getIfAvailable();
            if (search != null && search.onDevice()) {
                var match = search.find(me.getId(), storeId, preview.question(), preview.candidates());
                reply = introService.confirmSemanticReply(me, storeId, preview, match);
            }
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                reply, "답변 미리보기를 확인했어요."));
    }

    public record StoreFaqQuestion(@NotBlank @Size(max = 300) String question) { }

    @PreAuthorize(STORE_FAQ_ACCESS)
    @GetMapping("/stores/{storeId}/ai-knowledge")
    public ResponseEntity<ApiResponse<StoreAiKnowledge>> storeAiKnowledge(@PathVariable Long storeId) {
        Member me = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                introService.getStoreAiKnowledge(me, storeId), "답변 자료를 불러왔어요."));
    }

    @PreAuthorize(STORE_FAQ_ACCESS)
    @PutMapping("/stores/{storeId}/ai-knowledge")
    public ResponseEntity<ApiResponse<StoreAiKnowledge>> saveStoreAiKnowledge(
            @PathVariable Long storeId, @Valid @RequestBody StoreAiSave request) {
        Member me = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        var saved = introService.saveStoreAiKnowledge(me, storeId, request.revision(), request.items());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(saved, "답변 자료를 저장했어요."));
    }

    public record StoreAiSave(@NotBlank @Pattern(regexp = "[0-9a-f]{64}") String revision,
                              @NotNull @Size(max = StoreAiKnowledge.MAX_ITEMS) List<@NotNull @Valid Item> items) { }

    @PreAuthorize("hasRole('BUSINESS') and @memberPlanService.canPreviewStoreFaq(principal)")
    @PutMapping("/stores/{storeId}/ai-auto-reply")
    public ResponseEntity<ApiResponse<StoreAiKnowledge>> updateStoreAutoReply(@PathVariable Long storeId,
            @Valid @RequestBody AutoReply request) {
        Member me = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                introService.changeStoreAutoReply(me, storeId, request.enabled()), "고객 자동 답변 설정을 저장했어요."));
    }

    public record AutoReply(@NotNull Boolean enabled) { }

    @PreAuthorize("isAuthenticated()")
    @PutMapping("/stores/{storeId}")
    public ResponseEntity<ApiResponse<ChatIntroResponse>> updateStore(
            @PathVariable Long storeId,
            @Valid @RequestBody ChatIntroRequest request) {
        Member me = SecurityUtil.getCurrentMember("로그인이 필요해요.");
        return ResponseEntity.ok(ApiResponse.success(
                introService.updateStoreIntro(me, storeId, request), "자동 응답을 저장했어요."));
    }
}
