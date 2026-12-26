package kr.it.reserve.global.security.ip;

import kr.it.reserve.global.redis.RedisFailureBackoff;
import kr.it.reserve.global.redis.RedisNamespace;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;
import java.util.List;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(IpProtectionProperties.class)
public class IpProtectionConfiguration {
    @Bean
    @ConditionalOnProperty(prefix = "reserve.security.ip-protection", name = "enabled", havingValue = "true")
    IpProtectionStore ipProtectionStore(StringRedisTemplate redis, RedisNamespace namespace, RedisFailureBackoff backoff,
            IpProtectionProperties properties, @Value("${reserve.redis.username:}") String username) {
        if (namespace == RedisNamespace.PRODUCTION && (!"reserve_app".equals(username)
                || properties.getTrustedProxies().isEmpty() || properties.getTrustedProxies().stream()
                .anyMatch(proxy -> !(proxy.endsWith("/32") || proxy.endsWith("/128"))))) {
            throw new IllegalArgumentException("Production IP protection requires the restricted Redis user and individual proxy addresses");
        }
        return new IpProtectionStore(redis, namespace, backoff);
    }

    @Bean
    IpLoginProtection ipLoginProtection(IpProtectionProperties properties, ObjectProvider<IpProtectionStore> store,
            @Value("${server.tomcat.remoteip.internal-proxies:}") String ingress) {
        if (ingress.isBlank()) return new IpLoginProtection(properties, store.getIfAvailable());
        // 로그인 보호를 끈 동안에도 일반 요청 제한은 같은 ingress의 실제 클라이언트 주소를 사용한다.
        if (!ingress.endsWith(ingress.contains(":") ? "/128" : "/32")
                || properties.isEnabled() && !List.of(ingress).equals(properties.getTrustedProxies())) {
            throw new IllegalArgumentException("IP protection and Tomcat require the same isolated proxy address");
        }
        return new IpLoginProtection(properties, store.getIfAvailable(), new TrustedClientIp(List.of(ingress)));
    }
}
