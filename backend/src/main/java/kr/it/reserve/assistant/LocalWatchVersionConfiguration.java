package kr.it.reserve.assistant;

import kr.it.reserve.config.ApiPaths;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ApiVersionConfigurer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
@Conditional(AiAssistantAccess.LocalAutomation.class)
class LocalWatchVersionConfiguration implements WebMvcConfigurer {
    @Override
    public void configureApiVersioning(ApiVersionConfigurer versions) {
        // 로컬 자동 신청의 상태 조회에서만 협상하고 기존 경로와 무버전 요청은 유지해요.
        versions.useVersionResolver(request -> {
            String path = request.getServletPath();
            if (path.isEmpty()) path = request.getRequestURI().substring(request.getContextPath().length());
            if (!"GET".equals(request.getMethod()) || !ApiPaths.matchesAlias(path, "/api/ai/reservation-watch")) {
                return null;
            }
            return request.getHeader("API-Version");
        }).setVersionRequired(false).addSupportedVersions("1.0");
    }
}
