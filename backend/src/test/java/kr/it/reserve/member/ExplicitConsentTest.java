package kr.it.reserve.member;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.config.ApiVersionConfiguration;
import kr.it.reserve.config.controller.AuthApiController;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.global.error.GlobalExceptionHandler;
import kr.it.reserve.member.dto.MemberSignupRequest;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.service.MemberService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ExplicitConsentTest {
    private static final String MEMBER_HEADER = "X-Reserve-Member-Id";
    private final MemberService service = mock(MemberService.class);
    private final Member member = Member.builder().id(13L).build();
    private final AuthApiController controller = new AuthApiController(service, null, null, null, null, null, null);
    private final ObjectMapper mapper = new ObjectMapper();

    @AfterEach void clearAuthentication() { SecurityContextHolder.clearContext(); }

    private MockHttpServletRequest matchingRequest() {
        var request = new MockHttpServletRequest();
        request.addHeader(MEMBER_HEADER, "13");
        return request;
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/auth/agree-terms", "/api/v1/auth/agree-terms"})
    void socialAgreementRequiresOneMatchingAccountBeforeRecordingConsent(String path) throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(controller)
                .setCustomHandlerMapping(new ApiVersionConfiguration()::getRequestMappingHandlerMapping)
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
        String json = "{\"termsAgreed\":true,\"marketingAgreed\":true}";
        for (List<String> ids : List.of(List.<String>of(), List.of("14"), List.of("013"), List.of("13", "14"))) {
            var request = post(path).contentType(MediaType.APPLICATION_JSON).content(json);
            ids.forEach(id -> request.header(MEMBER_HEADER, id));
            mvc.perform(request).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.message").value("로그인 상태가 변경됐어요. 새로고침 후 다시 시도해주세요."));
        }
        verifyNoInteractions(service);

        when(service.agreeTerms(13L, true)).thenReturn(new MemberService.AgreementResult(true, LocalDate.of(2026, 12, 29)));
        mvc.perform(post(path).header(MEMBER_HEADER, "13").contentType(MediaType.APPLICATION_JSON).content(json))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.marketingAgreed").value(true));
        verify(service).agreeTerms(13L, true);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"marketingAgreed\":true}", "{\"termsAgreed\":\"true\"}",
            "{\"termsAgreed\":false}", "{\"termsAgreed\":true,\"marketingAgreed\":1}",
            "{\"termsAgreed\":true,\"marketingAgreed\":null}"})
    void socialAgreementRequiresAnExplicitDecision(String json) throws IOException {
        var body = mapper.readValue(json, new TypeReference<Map<String, Object>>() {});
        assertThatThrownBy(() -> controller.agreeTerms(member, body, matchingRequest())).isInstanceOf(AuthException.class);
        verifyNoInteractions(service);
    }

    @Test
    void omittedMarketingMeansNoOptIn() {
        var result = new MemberService.AgreementResult(false, LocalDate.of(2026, 12, 29));
        when(service.agreeTerms(13L, false)).thenReturn(result);
        assertThat(controller.agreeTerms(member, Map.of("termsAgreed", true), matchingRequest()).getData()).isEqualTo(result);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"termsAgreed\":1}", "{\"termsAgreed\":\"true\"}",
            "{\"marketingAgreed\":null}", "{\"marketingAgreed\":1}", "{\"marketingAgreed\":\"true\"}"})
    void localSignupNeverCoercesOtherValuesToConsent(String json) {
        assertThatThrownBy(() -> mapper.readValue(json, MemberSignupRequest.class)).isInstanceOf(IOException.class);
    }
}
