package kr.it.reserve.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.http.converter.HttpMessageConverters;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.web.client.RestTemplate;

@Configuration
public class RestTemplateConfig {

    @Bean
    @Primary
    public RestTemplate restTemplate(ObjectMapper mapper) {
        return create(mapper, 10_000);
    }

    @Bean
    public RestTemplate portoneRestTemplate(ObjectMapper mapper) {
        return create(mapper, 60_000);
    }

    private RestTemplate create(ObjectMapper mapper, int readTimeoutMillis) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5_000);
        factory.setReadTimeout(readTimeoutMillis);
        // 서버 응답과 외부 PG 요청에 같은 JSON 계약을 적용한다.
        var converters = HttpMessageConverters.forClient().registerDefaults()
                .withJsonConverter(new MappingJackson2HttpMessageConverter(mapper)).build();
        var template = new RestTemplate(converters);
        template.setRequestFactory(factory);
        return template;
    }
}
