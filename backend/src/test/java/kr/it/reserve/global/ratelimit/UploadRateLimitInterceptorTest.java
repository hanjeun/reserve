package kr.it.reserve.global.ratelimit;

import kr.it.reserve.config.util.SecurityUtil;

import kr.it.reserve.feed.controller.FeedController;
import kr.it.reserve.feed.news.controller.StoreNewsController;
import kr.it.reserve.feed.news.service.StoreNewsEvents;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.feed.service.FeedMediaService;
import kr.it.reserve.feed.service.FeedModerationService;
import kr.it.reserve.feed.service.FeedService;
import kr.it.reserve.global.error.FileException;
import kr.it.reserve.global.error.GlobalExceptionHandler;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.review.controller.ReviewApiController;
import kr.it.reserve.review.service.ReviewService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class UploadRateLimitInterceptorTest {
    private final FeedMediaService media = mock(FeedMediaService.class);
    private final ReviewService reviews = mock(ReviewService.class);
    private final Member member = Member.builder().id(41L).build();
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        var limits = new ResourceRateLimiter(null, Clock.fixed(Instant.EPOCH, ZoneOffset.UTC), new byte[32]);
        var limiter = new RateLimiter();
        var feed = new FeedController(mock(FeedService.class), media, mock(FeedModerationService.class), limiter);
        var news = new StoreNewsController(mock(StoreNewsService.class), media, limiter, mock(StoreNewsEvents.class));
        mvc = MockMvcBuilders.standaloneSetup(feed, news, new ReviewApiController(reviews, limiter))
                .setControllerAdvice(new GlobalExceptionHandler())
                .addInterceptors(new UploadRateLimitInterceptor(limits,
                        () -> SecurityUtil.isLoggedIn() ? SecurityUtil.getCurrentMemberId() : null))
                .build();
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
    }

    @AfterEach
    void clearAuthentication() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void fullSizePhotoFitsButAnotherPartCannotUseTheMultipartAllowance() throws Exception {
        var image = new MockMultipartFile("file", "image.jpg", "image/jpeg", new byte[8 * 1024 * 1024]);
        mvc.perform(multipart("/api/feed/media").file(image).param("description", "합성"))
                .andExpect(status().isOk());
        mvc.perform(multipart("/api/feed/media").file(image).file(photo("other")))
                .andExpect(status().isPayloadTooLarge());
        verify(media, times(1)).upload(eq(41L), any());
    }

    @Test
    void feedAndNewsShareEightUploadsAndRejectBeforeTheStorageService() throws Exception {
        for (int i = 0; i < 6; i++) {
            mvc.perform(multipart("/api/feed/media").file(photo("file"))).andExpect(status().isOk());
        }
        for (int i = 0; i < 2; i++) {
            mvc.perform(multipart("/api/store-news/media").file(photo("file"))).andExpect(status().isOk());
        }
        mvc.perform(multipart("/api/feed/media").file(photo("file")))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "60"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.message").value("파일 업로드 한도에 도달했어요. 약 1분 후 다시 시도해주세요."));
        verify(media, times(6)).upload(eq(41L), any());
        verify(media, times(2)).uploadNews(eq(41L), any());
    }

    @Test
    void multipartReviewCountsOneSaveAndFivePhotosWhileItsJsonPartUsesNoUploadQuota() throws Exception {
        for (int i = 0; i < 5; i++) {
            var request = multipart("/api/reviews").file(review());
            for (int index = 0; index < 5; index++) request.file(photo("photos"));
            mvc.perform(request).andExpect(status().isCreated());
        }
        mvc.perform(multipart("/api/reviews").file(review()).file(photo("photos")))
                .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "600"));
        mvc.perform(multipart("/api/reviews").file(review())).andExpect(status().isCreated());
        verify(reviews, times(6)).createReview(any(), eq(member), anyList());
    }

    @Test
    void oversizedMultipartKeepsTheTransportLimitAndDoesNotSuggestRetrying() throws Exception {
        when(media.upload(eq(41L), any())).thenThrow(new org.springframework.web.multipart.MaxUploadSizeExceededException(8L * 1024 * 1024));
        mvc.perform(multipart("/api/feed/media").file(photo("file")))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().doesNotExist("Retry-After"))
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    void rejectedStorageOperationsReleaseTheirRequestSlots() throws Exception {
        when(media.upload(eq(41L), any())).thenThrow(FileException.invalid("합성 사진 오류")).thenThrow(
                FileException.invalid("합성 사진 오류")).thenReturn(null);
        for (int i = 0; i < 2; i++) {
            mvc.perform(multipart("/api/feed/media").file(photo("file"))).andExpect(status().isBadRequest());
        }
        mvc.perform(multipart("/api/feed/media").file(photo("file"))).andExpect(status().isOk());
    }

    private static MockMultipartFile photo(String field) {
        return new MockMultipartFile(field, "synthetic.png", "image/png", new byte[12]);
    }

    private static MockMultipartFile review() {
        return new MockMultipartFile("review", "review.json", "application/json", """
                {"reservationId":41,"rating":5,"title":"합성 제목","content":"합성 내용"}
                """.getBytes(StandardCharsets.UTF_8));
    }
}
