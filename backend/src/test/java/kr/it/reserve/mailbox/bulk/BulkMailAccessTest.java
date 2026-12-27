package kr.it.reserve.mailbox.bulk;

import jakarta.validation.Validation;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class BulkMailAccessTest {
    @EnableMethodSecurity
    static class MethodGuard {}

    @Test
    void checksEveryEntryPointBeforeUsingTheRequest() {
        var service = mock(BulkMailService.class);
        var request = new BulkMailRequest(List.of("one@example.test", "two@example.test"), "안내", "본문", false);
        UUID id = UUID.randomUUID();
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().getPropertySources().addFirst(new org.springframework.core.env.MapPropertySource(
                    "isolated", java.util.Map.of("reserve.mail.bulk.enabled", "true")));
            context.register(MethodGuard.class);
            context.registerBean("bulkController", BulkMailController.class, () -> new BulkMailController(service));
            context.refresh();
            var controller = context.getBean(BulkMailController.class);
            for (Role role : List.of(Role.USER, Role.BUSINESS, Role.ADMIN)) {
                var user = Member.builder().id(7L).role(role).build();
                SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user, null,
                        List.of(new SimpleGrantedAuthority("ROLE_" + role.name()))));
                if (role != Role.ADMIN) {
                    assertThatThrownBy(() -> controller.submit(user, id, request)).isInstanceOf(AccessDeniedException.class);
                    assertThatThrownBy(() -> controller.upload(user, id, request, List.of())).isInstanceOf(AccessDeniedException.class);
                    assertThatThrownBy(() -> controller.status(user, id)).isInstanceOf(AccessDeniedException.class);
                    verifyNoInteractions(service);
                } else {
                    var receipt = new BulkMailReceipt(id.toString(), true, 2, 2, 0, 0, 0, 0, List.of());
                    when(service.submit(7, id, request, List.of())).thenReturn(receipt);
                    assertThat(controller.submit(user, id, request).getStatusCode().value()).isEqualTo(202);
                    assertThat(controller.status(user, id).getHeaders().getCacheControl()).isEqualTo("no-store");
                    verify(service).status(7, id);
                }
            }
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void rejectsInvalidAddressesHeaderInjectionAndOversizedRecipientLists() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var addresses = List.of("one@example.test", "two@example.test");
            assertThat(validator.validate(new BulkMailRequest(addresses, "안내", "내용", true))).isEmpty();
            assertThat(validator.validate(new BulkMailRequest(addresses, "안내\r\nBcc: other@example.test", "내용", true))).isNotEmpty();
            assertThat(validator.validate(new BulkMailRequest(List.of("a", "b"), "안내", "내용", true))).isNotEmpty();
            var tooMany = IntStream.range(0, 501).mapToObj(i -> i + "@example.test").toList();
            assertThat(validator.validate(new BulkMailRequest(tooMany, "안내", "내용", true))).isNotEmpty();
        }
    }
}
