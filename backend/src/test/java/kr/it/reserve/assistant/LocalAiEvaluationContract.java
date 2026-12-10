package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.springframework.data.domain.PageImpl;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

public final class LocalAiEvaluationContract {
    public static void main(String[] args) throws Exception {
        var mapper = new ObjectMapper();
        if (args.length == 2 && "--smoke".equals(args[0])) {
            smoke(mapper, Instant.parse(args[1]));
            return;
        }
        if (args.length != 0) throw new IllegalArgumentException("Expected --smoke and the verified credit cutoff");
        try (var mcp = new LocalAiMcp(mock(StoreService.class), mock(SearchService.class),
                mock(ReservationService.class), mock(FavoriteService.class), mapper)) {
            var model = new OpenAiStoreSearch(mapper, "", false);
            var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), "평가 질문", true, "medium", null, null);
            var body = model.request(turn, false, List.of(), mcp, OpenAiStoreSearch.Reasoning.forRequest("medium"));
            System.out.println(mapper.writeValueAsString(Map.of("date", ServiceTime.today().toString(), "request", body)));
        }
    }

    private static void smoke(ObjectMapper mapper, Instant cutoff) {
        var key = System.getenv("OPENAI_API_KEY");
        if (key == null || !Instant.now().isBefore(cutoff)) throw new IllegalStateException("Local evaluation credentials or free credits unavailable");
        var storeService = mock(StoreService.class);
        var reservations = mock(ReservationService.class);
        var limits = mock(LocalAiTurnLimits.class);
        var today = ServiceTime.today();
        var store = StoreResponse.builder().id(31L).publicId(UUID.randomUUID().toString()).name("합성 가게")
                .bookingType("SLOT").reservationEnabled(true).build();
        var scope = new StoreService.SearchScope(null, null);
        when(storeService.searchStoresPaged(scope, null, "rating", 0, 5, null, null)).thenReturn(new PageImpl<>(List.of(store)));
        when(reservations.getAvailability(31L, today)).thenReturn(List.of(new SlotAvailabilityResponse("19:30", true, 2)));
        var member = Member.builder().id(7L).role(Role.ADMIN).build();
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(eq(member.getId()), any(UUID.class))).thenReturn(() -> { });
        var model = new OpenAiStoreSearch(mapper, key, false);
        try (var mcp = new LocalAiMcp(storeService, mock(SearchService.class), reservations, mock(FavoriteService.class), mapper)) {
            SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of()));
            var controller = new LocalAiAssistantController(mcp, limits, model);
            String first = "오늘 예약할만한 곳 추천좀";
            var previous = new LocalAiAssistantController.PreviousTurn(first, "어느 지역이나 어떤 종류의 가게를 찾으세요?", false);
            var turns = List.of(new LocalAiAssistantController.Turn(UUID.randomUUID(), first, true, "medium", null, null),
                    new LocalAiAssistantController.Turn(UUID.randomUUID(), "그냥 아무곳이나", true, "medium", previous, null));
            for (var turn : turns) {
                if (!Instant.now().isBefore(cutoff)) throw new IllegalStateException("Local evaluation credit window closed");
                var result = controller.search(turn).getBody().getData();
                assertThat(result.needsCondition()).isFalse();
                assertThat(result.searchContext().date()).isEqualTo(today.toString());
                assertThat(result.stores()).singleElement().satisfies(match -> {
                    assertThat(match.publicId()).isEqualTo(store.getPublicId());
                    assertThat(match.availability().times()).containsExactly("19:30");
                });
            }
            verify(limits, times(2)).reserveProvider(eq(member.getId()), any(UUID.class));
            verify(reservations, times(2)).getAvailability(31L, today);
            System.out.println("Local recommendation smoke: two live turns returned the verified synthetic slot without asking for an area.");
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
