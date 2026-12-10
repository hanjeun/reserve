package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:ai_reservation_confirmation;MODE=MySQL")
@AutoConfigureMockMvc
class AiReservationConfirmationTest {
    @Autowired EntityManager entities;
    @Autowired TransactionTemplate transaction;
    @Autowired MockMvc mvc;
    @Autowired StoreService stores;
    @Autowired ReservationService reservations;
    @Autowired FavoriteService favorites;
    @Autowired SearchService search;
    @Autowired ObjectMapper json;

    @Test void managementProposalsOnlyChangeTheSelectedReservationAfterConfirmation() throws Exception {
        var member = Member.builder().name("합성 회원").email("ai-fixture@example.invalid").role(Role.ADMIN).termsAgreed(true).build();
        var owner = Member.builder().name("합성 사업자").email("ai-owner@example.invalid").role(Role.BUSINESS).build();
        var store = Store.builder().name("reserve").owner(owner).bookingType(Store.BookingType.SLOT)
                .openTime(LocalTime.of(9, 0)).closeTime(LocalTime.of(18, 0)).reservationSlotMinutes(30)
                .autoApprovalEnabled(false).noShowDeposit(0).emailNotificationEnabled(false).build();
        var original = ServiceTime.today().plusDays(2);
        var booking = Reservation.builder().member(member).store(store).reservationDate(original).reservationTime(LocalTime.NOON)
                .guestCount(1).status(Reservation.ReservationStatus.PENDING).build();
        transaction.executeWithoutResult(status -> {
            entities.persist(member);
            entities.persist(owner);
            entities.persist(store);
            entities.persist(booking);
        });
        var auth = UsernamePasswordAuthenticationToken.authenticated(member, null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        var limits = mock(LocalAiTurnLimits.class);
        var model = mock(OpenAiStoreSearch.class);
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(eq(member.getId()), any())).thenReturn(() -> {});
        when(model.configured()).thenReturn(true);
        try (var mcp = new LocalAiMcp(stores, search, reservations, favorites, json)) {
            var assistant = new LocalAiAssistantController(mcp, limits, model);
            SecurityContextHolder.getContext().setAuthentication(auth);
            var change = proposal(assistant, "reserve 예약 오후 2시로 변경해줘");
            assertThat(change.kind()).isEqualTo("UPDATE");
            assertThat(change.time()).isEqualTo("14:00");
            assertThat(read(booking.getId()).getReservationTime()).isEqualTo(LocalTime.NOON);
            String path = "/api/reservations/" + booking.getId();
            var tomorrow = original.plusDays(1);
            mvc.perform(patch(path).with(authentication(auth)).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsBytes(Map.of("reservationDate", tomorrow.toString(), "reservationTime", change.time(), "guestCount", 2))))
                    .andExpect(status().isOk());
            var changed = read(booking.getId());
            assertThat(changed.getReservationDate()).isEqualTo(tomorrow);
            assertThat(changed.getReservationTime()).isEqualTo(LocalTime.of(14, 0));
            assertThat(changed.getGuestCount()).isEqualTo(2);
            SecurityContextHolder.getContext().setAuthentication(auth);
            assertThat(proposal(assistant, "내 예약을 취소해줘").kind()).isEqualTo("CANCEL");
            assertThat(read(booking.getId()).getStatus()).isEqualTo(Reservation.ReservationStatus.PENDING);
            mvc.perform(patch(path + "/cancel").with(authentication(auth)).with(csrf())).andExpect(status().isOk());
            var cancelled = read(booking.getId());
            assertThat(cancelled.getStatus()).isEqualTo(Reservation.ReservationStatus.CANCELLED);
            assertThat(cancelled.getCancellationActor()).isEqualTo(Reservation.CancellationActor.CUSTOMER);
            verify(limits, never()).reserveProvider(anyLong(), any());
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private Reservation read(Long id) {
        return entities.find(Reservation.class, id);
    }

    private LocalAiAssistantController.ReservationAction proposal(LocalAiAssistantController assistant, String text) {
        var turn = new LocalAiAssistantController.Turn(UUID.randomUUID(), text, true, "low", null, null);
        return assistant.search(turn).getBody().getData().reservationAction();
    }
}
