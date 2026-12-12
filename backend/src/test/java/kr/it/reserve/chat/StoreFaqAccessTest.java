package kr.it.reserve.chat;

import kr.it.reserve.chat.controller.ChatIntroController;
import kr.it.reserve.chat.dto.StoreAiKnowledge;
import kr.it.reserve.chat.service.ChatIntroService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.service.MemberPlanService;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class StoreFaqAccessTest {
    @EnableMethodSecurity
    static class MethodSecurity {}

    @Test
    void planPermissionControlsKnowledgeAndPreviewButNeverAllowsAdminToEnableCustomerReplies() {
        Member admin = Member.builder().id(11L).role(Role.ADMIN).build();
        var plans = mock(MemberPlanService.class);
        var replies = mock(ChatIntroService.class);
        var question = new ChatIntroController.StoreFaqQuestion("영업시간은 언제인가요?");
        var draft = new ChatIntroController.StoreAiSave(StoreAiKnowledge.of(31L, List.of()).revision(), List.of());
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean("memberPlanService", MemberPlanService.class, () -> plans);
            context.registerBean(ChatIntroService.class, () -> replies);
            context.register(MethodSecurity.class, ChatIntroController.class);
            context.refresh();
            var controller = context.getBean(ChatIntroController.class);
            SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                    admin, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN"))));
            when(plans.enabled()).thenReturn(true);
            assertThatThrownBy(() -> controller.storeAiKnowledge(31L)).isInstanceOf(AccessDeniedException.class);
            assertThatThrownBy(() -> controller.saveStoreAiKnowledge(31L, draft)).isInstanceOf(AccessDeniedException.class);
            assertThatThrownBy(() -> controller.previewStoreReply(31L, question)).isInstanceOf(AccessDeniedException.class);

            when(plans.canPreviewStoreFaq(admin)).thenReturn(true);
            when(replies.previewStoreReply(admin, 31L, question.question())).thenReturn(StoreAiKnowledge.Preview.immediate(null));
            controller.storeAiKnowledge(31L);
            controller.saveStoreAiKnowledge(31L, draft);
            controller.previewStoreReply(31L, question);
            verify(replies).getStoreAiKnowledge(admin, 31L);
            verify(replies).saveStoreAiKnowledge(admin, 31L, draft.revision(), draft.items());
            verify(replies).previewStoreReply(admin, 31L, question.question());
            assertThatThrownBy(() -> controller.updateStoreAutoReply(31L, new ChatIntroController.AutoReply(true)))
                    .isInstanceOf(AccessDeniedException.class);
            verify(replies, never()).changeStoreAutoReply(admin, 31L, true);
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
