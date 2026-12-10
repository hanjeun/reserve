package kr.it.reserve.assistant;

import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.entity.Member;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.client.RestClient;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.SocketException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class LocalAiStopTest {
    @AfterEach
    void clearPrincipal() { SecurityContextHolder.clearContext(); }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void stopsOnlyTheOwnersExchangeWhileWaitingForHeadersOrBody(boolean sendHeaders) throws Exception {
        var turns = new LocalAiActiveTurns();
        var id = UUID.randomUUID();
        var waiting = new CountDownLatch(1);
        try (var server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
             var http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
             var workers = Executors.newVirtualThreadPerTaskExecutor();
             var turn = turns.open(7, id)) {
            server.setSoTimeout(6000);
            var disconnected = workers.submit(() -> {
                try (var peer = server.accept();
                     var reader = new BufferedReader(new InputStreamReader(peer.getInputStream(), StandardCharsets.US_ASCII))) {
                    peer.setSoTimeout(6000);
                    String line;
                    do { line = reader.readLine(); } while (line != null && !line.isEmpty());
                    if (line == null) return false;
                    if (sendHeaders) {
                        var output = peer.getOutputStream();
                        output.write("HTTP/1.1 200 OK\r\nContent-Length: 80\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                        output.flush();
                    } else {
                        waiting.countDown();
                    }
                    try { return reader.read() == -1; }
                    catch (SocketException reset) { return true; }
                }
            });
            var factory = new JdkClientHttpRequestFactory(http);
            factory.setReadTimeout(Duration.ofSeconds(8));
            var client = RestClient.builder().requestFactory(factory).build();
            var response = workers.submit(() -> turn.callModel(() -> client.get()
                    .uri("http://127.0.0.1:" + server.getLocalPort() + "/response")
                    .exchange((request, reply) -> {
                        waiting.countDown();
                        return reply.getBody().readAllBytes();
                    })));
            assertThat(waiting.await(4, SECONDS)).isTrue();
            turns.stop(8, id);
            assertThat(response.isDone()).isFalse();
            turns.stop(7, id);
            turns.stop(7, id);
            assertThatThrownBy(() -> response.get(4, SECONDS)).cause()
                    .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
            assertThat(disconnected.get(4, SECONDS)).isTrue();
        }
    }

    @Test
    void acceptsAnEarlyStopOnlyForItsAuthorizedOwnerBeforeReservingUsage() {
        var id = UUID.randomUUID();
        var model = mock(OpenAiStoreSearch.class);
        when(model.configured()).thenReturn(true);
        var limits = mock(LocalAiTurnLimits.class);
        var mcp = mock(LocalAiMcp.class);
        var controller = new LocalAiAssistantController(mcp, limits, model);
        var principal = mock(Member.class);
        when(principal.getId()).thenReturn(7L);
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        assertThatThrownBy(() -> controller.stop(id)).isInstanceOfSatisfying(BusinessException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        when(principal.isAdmin()).thenReturn(true);
        assertThat(controller.stop(id).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        var request = new LocalAiAssistantController.Turn(id, "안녕하세요", true, "medium", null, null);
        assertThatThrownBy(() -> controller.search(request)).isInstanceOfSatisfying(BusinessException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        verifyNoInteractions(limits, mcp);
    }
}
