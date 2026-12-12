package kr.it.reserve.feed.controller;

import jakarta.servlet.http.HttpServletRequest;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.feed.FeedException;
import kr.it.reserve.feed.dto.FeedDto;
import kr.it.reserve.feed.service.FeedCommentService;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

import static kr.it.reserve.feed.controller.FeedController.response;

@RestController
@RequestMapping({"/api/profiles", "/api/feed/authors"})
@RequiredArgsConstructor
public class PublicProfileController {
    private final FeedService feeds;
    private final RateLimiter limiter;
    private final FeedCommentService comments;

    @GetMapping("/{publicId}")
    public ResponseEntity<ApiResponse<FeedDto.Profile>> author(@PathVariable String publicId, HttpServletRequest http) {
        Long viewer = reader(http);
        return response(viewer == null ? feeds.publicProfile(publicId) : feeds.publicProfile(publicId, viewer), "프로필 조회 성공");
    }

    @GetMapping("/{publicId}/posts")
    public ResponseEntity<ApiResponse<Page<FeedDto.Post>>> authorPosts(@PathVariable String publicId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "12") int size, HttpServletRequest http) {
        return response(feeds.authorPosts(publicId, page, size, reader(http)), "작성한 게시물 조회 성공");
    }

    @GetMapping("/{publicId}/comments")
    public ResponseEntity<ApiResponse<Page<FeedDto.ProfileComment>>> authorComments(@PathVariable String publicId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "12") int size, HttpServletRequest http) {
        return response(comments.authorComments(publicId, page, size, reader(http)), "작성한 댓글 조회 성공");
    }

    @GetMapping("/{publicId}/reviews")
    public ResponseEntity<ApiResponse<Page<FeedDto.ProfileReview>>> authorReviews(@PathVariable String publicId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "12") int size, HttpServletRequest http) {
        return response(feeds.authorReviews(publicId, page, size, reader(http)), "작성한 리뷰 조회 성공");
    }

    @GetMapping("/{publicId}/stores")
    public ResponseEntity<ApiResponse<Page<FeedDto.ProfileStore>>> authorStores(@PathVariable String publicId,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "12") int size,
            @RequestParam(required = false) UUID store, HttpServletRequest http) {
        return response(feeds.authorStores(publicId, page, size, reader(http), store == null ? null : store.toString()), "프로필 가게 조회 성공");
    }

    private Long reader(HttpServletRequest request) {
        Long viewer = SecurityUtil.isLoggedIn() ? SecurityUtil.getCurrentMemberId() : null;
        if (!limiter.tryConsume("feed-profile-read-ip:" + IpExtractor.extract(request), RateLimiter.Policy.PROFILE_READ)
                || viewer != null && !limiter.tryConsume("feed-profile-read-member:" + viewer, RateLimiter.Policy.PROFILE_READ)) {
            throw new FeedException("프로필을 너무 자주 조회했어요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
        return viewer;
    }
}
