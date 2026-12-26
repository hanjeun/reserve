package kr.it.reserve.global.holiday;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.client.support.RestClientAdapter;
import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.invoker.HttpServiceProxyFactory;

import java.net.URI;

public interface HolidayClient {
    @GetExchange
    String fetch(URI address);
}

@Configuration(proxyBeanMethods = false)
class HolidayClientConfiguration {
    @Bean
    HolidayClient holidayClient(RestTemplate transport) {
        // 기존 연결 제한과 인코딩이 끝난 공공데이터포털 주소를 그대로 사용해요.
        return HttpServiceProxyFactory.builderFor(RestClientAdapter.create(RestClient.create(transport)))
                .build().createClient(HolidayClient.class);
    }
}
