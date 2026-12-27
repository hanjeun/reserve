package kr.it.reserve.search;

import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.search.WorkspaceSearchAccess;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorkspaceSearchServiceTest {
    private final WorkspaceSearchAccess access = mock(WorkspaceSearchAccess.class);
    private final AdminWorkspaceSearch admin = mock(AdminWorkspaceSearch.class);
    private final BusinessWorkspaceSearch owner = mock(BusinessWorkspaceSearch.class);
    private final SearchMetrics metrics = mock(SearchMetrics.class);
    private final WorkspaceSearchService service = new WorkspaceSearchService(access, admin, owner,
            new SearchService(null, null, metrics), metrics);
    private final Member viewer = Member.builder().id(3L).role(Role.ADMIN).termsAgreed(true).build();
    private final SearchResponse.Item hit = new SearchResponse.Item(1L, "receivedMail", "받은 메일 #1",
            "2026.12.22 12:00", "/admin?tab=mailbox&mailFolder=received");

    @Test void revocationDuringReadDiscardsAllResults() {
        when(access.allowed(3L, Role.ADMIN)).thenReturn(true, false);
        when(admin.received(any())).thenReturn(List.of(hit));
        var denied = assertThrows(MemberException.class, () -> service.search(viewer, "aws", "mail"));
        assertEquals(HttpStatus.FORBIDDEN, denied.getStatus());
        verify(admin).received(any());
        verify(access, times(2)).allowed(3L, Role.ADMIN);
        verify(metrics, never()).response(anyString(), anyList());
        verifyNoInteractions(owner);
    }

    @Test void aReadFailureIsLocalToItsGroupAndDoesNotLeakDatabaseDetails() {
        when(access.allowed(3L, Role.ADMIN)).thenReturn(true);
        when(admin.received(any())).thenReturn(List.of(hit));
        when(admin.sent(any())).thenThrow(new QueryTimeoutException("sensitive-detail"));
        var result = service.search(viewer, "aws", "mail");
        assertEquals(3, result.groups().size());
        assertEquals(List.of(hit), result.groups().getFirst().items());
        var failed = result.groups().get(1);
        assertEquals(503, failed.error().status());
        assertTrue(failed.items().isEmpty());
        assertFalse(result.toString().contains("sensitive-detail"));
        verify(admin, never()).members(any());
        verifyNoInteractions(owner);
    }

    @Test void authorizationFailureAlsoBlocksAlreadyReadGroups() {
        when(access.allowed(3L, Role.ADMIN)).thenReturn(true);
        when(admin.received(any())).thenReturn(List.of(hit));
        when(admin.sent(any())).thenThrow(new AccessDeniedException("access revoked"));
        assertThrows(AccessDeniedException.class, () -> service.search(viewer, "aws", "mail"));
        verify(admin, never()).inquiries(any());
        verify(metrics, never()).response(anyString(), anyList());
    }
}
