package kr.it.reserve.assistant;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.entity.Member;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.cloud.contract.spec.Contract;
import org.springframework.core.retry.RetryPolicy;
import org.springframework.core.retry.RetryTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.restdocs.RestDocumentationContextProvider;
import org.springframework.restdocs.RestDocumentationExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.accept.DefaultApiVersionStrategy;
import org.springframework.web.accept.HeaderApiVersionResolver;
import org.springframework.web.accept.SemanticApiVersionParser;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.support.RestClientAdapter;
import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.invoker.HttpServiceProxyFactory;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.restdocs.mockmvc.MockMvcRestDocumentation.document;
import static org.springframework.restdocs.mockmvc.MockMvcRestDocumentation.documentationConfiguration;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(RestDocumentationExtension.class)
class LocalWatchHttpContractTest {
    static final String PATH = "/api/ai/reservation-watch";
    interface StatusClient {
        @GetExchange(PATH) String status();
    }

    @AfterEach void clear() {
        SecurityContextHolder.clearContext();
    }

    @Test void providerMatchesTheReadContract(RestDocumentationContextProvider docs) throws Exception {
        var contract = Contract.make(spec -> {
            spec.request(req -> { req.method("GET"); req.url(PATH); });
            spec.response(res -> {
                res.status(200);
                res.body(Map.of("success", true, "data", Map.of("state", "IDLE")));
            });
        });
        var member = mock(Member.class);
        when(member.isAdmin()).thenReturn(true);
        when(member.getId()).thenReturn(4L);
        var auth = new UsernamePasswordAuthenticationToken(member, null, List.of());
        auth.setDetails(new SecurityUtil.OAuthAuthenticationDetails(null, "test", "watch-test"));
        SecurityContextHolder.getContext().setAuthentication(auth);
        // 버전 헤더가 없는 기존 요청도 계속 받아요.
        var versions = new DefaultApiVersionStrategy(List.of(new HeaderApiVersionResolver("API-Version")),
                new SemanticApiVersionParser(), false, "1.0", false, null, null);
        versions.addSupportedVersion("1.0");
        var controller = new LocalReservationWatchController(mock(LocalReservationRunner.class), mock(RateLimiter.class),
                java.time.Clock.systemUTC(), mock(java.util.concurrent.ScheduledExecutorService.class));
        try {
            var mvc = MockMvcBuilders.standaloneSetup(controller).setApiVersionStrategy(versions)
                    .apply(documentationConfiguration(docs)).build();
            var path = contract.getRequest().getUrl().getServerValue().toString();
            var expected = (Map<?, ?>) contract.getResponse().getBody().getServerValue();
            mvc.perform(get(path).header("API-Version", "1.0"))
                    .andExpect(status().is((Integer) contract.getResponse().getStatus().getServerValue()))
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.success").value(expected.get("success")))
                    .andExpect(jsonPath("$.data.state").value(((Map<?, ?>) expected.get("data")).get("state")))
                    .andDo(document("reservation-watch-idle"));
            mvc.perform(get(path)).andExpect(status().isOk());
            mvc.perform(get(path).header("API-Version", "2.0")).andExpect(status().isBadRequest());
        } finally {
            controller.shutdown();
        }
    }

    @Test void retryOnlyAnUnavailableStatusRead() throws org.springframework.core.retry.RetryException {
        var builder = RestClient.builder();
        var server = MockRestServiceServer.bindTo(builder).build();
        var client = HttpServiceProxyFactory.builderFor(RestClientAdapter.create(builder.build()))
                .build().createClient(StatusClient.class);
        var reads = new RetryTemplate(RetryPolicy.builder().maxRetries(1).delay(Duration.ZERO)
                .includes(HttpServerErrorException.ServiceUnavailable.class).build());
        server.expect(requestTo(PATH)).andExpect(method(org.springframework.http.HttpMethod.GET))
                .andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
        server.expect(requestTo(PATH)).andRespond(withSuccess("{\"data\":{\"state\":\"IDLE\"}}", org.springframework.http.MediaType.APPLICATION_JSON));
        server.expect(requestTo(PATH)).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        assertThat(reads.execute(client::status)).contains("IDLE");
        assertThatThrownBy(() -> reads.execute(client::status))
                .hasRootCauseInstanceOf(org.springframework.web.client.HttpClientErrorException.Unauthorized.class);
        server.verify();
    }
}
