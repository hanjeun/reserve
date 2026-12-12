package kr.it.reserve.reservation;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.dto.PersonalSpaceSlotResponse;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.entity.Reservation.ReservationStatus;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.store.entity.BookingOpening;
import kr.it.reserve.store.entity.Store;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:personal_space_slots")
@AutoConfigureMockMvc
@Transactional
class PersonalSpaceReservationsTest {
    @Autowired EntityManager entities;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired ReservationService reservations;
    private final LocalDate date = ServiceTime.today().plusDays(2);
    private Member owner;
    private Member visitor;
    private Store space;

    @BeforeEach
    void fixture() {
        owner = member();
        visitor = member();
        space = store(true);
    }

    @Test
    void onlyTheCurrentPersonalOwnerCanReadAndNoOtherFieldsAreReturned() throws Exception {
        book(space, date, "09:00", 3, ReservationStatus.CONFIRMED);
        for (String prefix : List.of("/api", "/api/v1")) {
            mvc.perform(slots(prefix)).andExpect(status().isUnauthorized());
            mvc.perform(slots(prefix).param("ownerId", owner.getId().toString()).with(auth(visitor)))
                    .andExpect(status().isNotFound());
            var body = mvc.perform(slots(prefix).with(auth(owner)))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", containsString("no-store")))
                    .andExpect(header().string("Cache-Control", containsString("private")))
                    .andReturn().getResponse().getContentAsByteArray();
            var rows = mapper.readTree(body).path("data");
            assertThat(rows.size()).isEqualTo(2);
            assertThat(rows.get(0)).isEqualTo(mapper.readTree("""
                    {"time":"09:00","reservationCount":1,"guestCount":3,"remainingCapacity":1,"available":true}
                    """));
        }
        mvc.perform(get("/api/reservations/personal-space").param("storeId", "1").param("date", "invalid")
                .with(auth(owner))).andExpect(status().isBadRequest());
    }

    @Test
    void oneStoreReadAndOneAggregateForAllSlots() {
        book(space, date, "09:00", 3, ReservationStatus.CONFIRMED);
        book(space, date, "09:00", 1, ReservationStatus.PENDING);
        book(space, date, "09:30", 2, ReservationStatus.CANCELLED);
        book(space, date, "09:30", 1, ReservationStatus.REJECTED);
        book(space, date, "09:30", 1, ReservationStatus.CONFIRMED).setDeletedAt(ServiceTime.now());
        book(space, date.plusDays(1), "09:30", 2, ReservationStatus.CONFIRMED);
        book(store(false), date, "09:30", 2, ReservationStatus.CONFIRMED);
        entities.flush();
        entities.clear();
        var stats = entities.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        boolean wasEnabled = stats.isStatisticsEnabled();
        stats.setStatisticsEnabled(true);
        try {
            long before = stats.getPrepareStatementCount();
            assertThat(read(date)).containsExactly(
                    new PersonalSpaceSlotResponse("09:00", 2, 4, 0, false),
                    new PersonalSpaceSlotResponse("09:30", 0, 0, 4, true));
            assertThat(stats.getPrepareStatementCount() - before).isEqualTo(2);
        } finally {
            stats.setStatisticsEnabled(wasEnabled);
        }
    }

    @Test
    void removedSlotsAndElapsedBookingsStayVisibleWithoutReopening() {
        book(space, date, "08:30", 5, ReservationStatus.CONFIRMED);
        space.setBookingType(Store.BookingType.SESSION);
        space.setSessionTimeList(List.of(LocalTime.NOON));
        assertThat(read(date)).containsExactly(
                new PersonalSpaceSlotResponse("08:30", 1, 5, 0, false),
                new PersonalSpaceSlotResponse("12:00", 0, 0, 4, true));
        space.setClosedDateList(List.of(date));
        assertThat(read(date)).containsExactly(new PersonalSpaceSlotResponse("08:30", 1, 5, 0, false));
        var yesterday = ServiceTime.today().minusDays(1);
        book(space, yesterday, "12:00", 2, ReservationStatus.UNCONFIRMED);
        assertThat(read(yesterday)).containsExactly(new PersonalSpaceSlotResponse("12:00", 1, 2, 2, false));
    }

    @Test
    void unlimitedDayHonorsOpeningAdvanceAndDeadlineRules() {
        space.setBookingType(Store.BookingType.DAY);
        space.setMaxCapacityPerSlot(null);
        book(space, date, "09:00", 3, ReservationStatus.CONFIRMED);
        assertThat(read(date)).containsExactly(new PersonalSpaceSlotResponse("09:00", 1, 3, null, true));
        space.setBookingOpening(new BookingOpening(ServiceTime.now().plusDays(1), date, date));
        var closed = new PersonalSpaceSlotResponse("09:00", 1, 3, null, false);
        assertThat(read(date)).containsExactly(closed);
        space.setBookingOpening(null);
        space.setMaxAdvanceBookingDays(1);
        assertThat(read(date)).containsExactly(closed);
        space.setMaxAdvanceBookingDays(30);
        space.setBookingDeadlineHours(96);
        assertThat(read(date)).containsExactly(closed);
    }

    @Test
    void commercialAndClosedStoresAreNotPersonalEvenForTheirOwner() {
        Long commercial = store(false).getId();
        assertThatThrownBy(() -> reservations.getPersonalSpaceSlots(commercial, date, owner))
                .isInstanceOfSatisfying(ReservationException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        space.setDeletedAt(ServiceTime.now());
        assertThatThrownBy(() -> read(date)).isInstanceOfSatisfying(ReservationException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void suspendedStoresAndIneligibleOwnersHaveNoAccess() {
        owner.setRole(Role.ADMIN);
        assertForbidden();
        owner.setRole(Role.BUSINESS);
        assertForbidden();
        owner.setRole(Role.USER);
        owner.setTermsAgreed(false);
        assertForbidden();
        owner.setTermsAgreed(true);
        space.suspend(null, "fixture");
        assertForbidden();
    }

    private void assertForbidden() {
        assertThatThrownBy(() -> read(date)).isInstanceOfSatisfying(ReservationException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    private List<PersonalSpaceSlotResponse> read(LocalDate day) {
        return reservations.getPersonalSpaceSlots(space.getId(), day, owner);
    }

    private MockHttpServletRequestBuilder slots(String prefix) {
        return get(prefix + "/reservations/personal-space").param("storeId", space.getId().toString()).param("date", date.toString());
    }

    private static org.springframework.test.web.servlet.request.RequestPostProcessor auth(Member actor) {
        return authentication(new UsernamePasswordAuthenticationToken(actor, null, List.of(new SimpleGrantedAuthority("ROLE_USER"))));
    }

    private Member member() {
        Member value = Member.builder().name("공간 예시").email(UUID.randomUUID() + "@example.invalid")
                .role(Role.USER).termsAgreed(true).build();
        entities.persist(value);
        return value;
    }

    private Store store(boolean personal) {
        var value = Store.builder().name("공간").owner(owner).personalRegistration(personal)
                .openTime(LocalTime.of(9, 0)).closeTime(LocalTime.of(10, 0)).maxCapacityPerSlot(4)
                .autoApprovalEnabled(true).autoCompletionEnabled(true).emailNotificationEnabled(false).build();
        entities.persist(value);
        return value;
    }

    private Reservation book(Store store, LocalDate day, String time, int count, ReservationStatus status) {
        var value = Reservation.builder().store(store).member(visitor).reservationDate(day)
                .reservationTime(LocalTime.parse(time)).guestCount(count).specialRequest("비공개 메모").status(status).build();
        entities.persist(value);
        return value;
    }
}
