package kr.it.reserve.config;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.global.ratelimit.UploadRateLimitInterceptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * WebMvc 설정
 * 이미지는 S3 + CloudFront로 서빙하므로 로컬 파일 핸들러 불필요
 */
@Configuration
public class WebMvcConfig implements WebMvcConfigurer {
    private final ObjectProvider<ResourceRateLimiter> resourceLimits;

    public WebMvcConfig(ObjectProvider<ResourceRateLimiter> resourceLimits) {
        this.resourceLimits = resourceLimits;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        resourceLimits.ifAvailable(limits -> registry.addInterceptor(new UploadRateLimitInterceptor(limits,
                () -> SecurityUtil.isLoggedIn() ? SecurityUtil.getCurrentMemberId() : null)));
    }
}
