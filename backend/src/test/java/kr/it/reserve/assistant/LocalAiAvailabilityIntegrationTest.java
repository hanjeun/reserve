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
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalTime;
import java.util.HashMap;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@Transactional
class LocalAiAvailabilityIntegrationTest {
    @Autowired EntityManager entities;
    @Autowired StoreService stores;
    @Autowired SearchService posts;
    @Autowired ReservationService reservations;
    @Autowired FavoriteService favorites;

    @Test
    void resolvesKoreanTomorrowsPublicCafeAndUsesBookedGuestCountsOnTheFollowup() {
        var owner = Member.builder().name("검증").email("hours@example.test").role(Role.BUSINESS).build();
        entities.persist(owner);
        var cafe = Store.builder().owner(owner).name("검증 공방").category("카페").address("서울 성동구 성수동")
                .bookingType(Store.BookingType.SESSION).sessionTimes("17:00,18:00,20:00,22:00").maxCapacityPerSlot(4).build();
        entities.persist(cafe);
        entities.persist(Store.builder().owner(owner).name("비공개 카페").address("서울 성동구 성수동").status(StoreStatus.BANNED)
                .bookingType(Store.BookingType.SESSION).sessionTimes("20:00").build());
        entities.persist(Store.builder().owner(owner).name("카페").address("서울 마포구")
                .bookingType(Store.BookingType.SESSION).sessionTimes("20:00").build());
        var date = ServiceTime.today().plusDays(1);
        entities.persist(Reservation.builder().store(cafe).member(owner).reservationDate(date).reservationTime(LocalTime.of(18, 0))
                .guestCount(2).status(Reservation.ReservationStatus.CONFIRMED).build());
        entities.flush();

        var args = new HashMap<String, Object>();
        args.put("region", "성수");
        args.put("keyword", "카페");
        args.put("date", "tomorrow");
        args.put("guests", 2);
        args.put("fromTime", null);
        args.put("untilTime", null);
        args.put("period", "evening");
        args.put("reuseConditions", false);
        try (var mcp = new LocalAiMcp(stores, posts, reservations, favorites, new ObjectMapper())) {
            var list = mcp.call(owner, null, LocalAiMcp.AVAILABLE_STORES, args);
            assertThat(list.stores()).hasSize(1);
            assertThat(list.stores().getFirst().publicId()).isEqualTo(cafe.getPublicId());
            assertThat(list.stores().getFirst().availability().times()).containsExactly("18:00", "20:00");
            var selected = new LocalAiSearchContext(cafe.getPublicId(), "카페", "성수", date.toString(), 2, "18:00", "21:00");
            args.keySet().removeAll(java.util.Set.of("region", "keyword", "reuseConditions"));
            args.put("store", "@selected");
            args.put("guests", 3);
            args.put("date", null);
            args.put("period", null);
            var followup = mcp.call(owner, null, selected, LocalAiMcp.AVAILABILITY, args);
            assertThat(followup.stores().getFirst().availability().times()).containsExactly("20:00");
            assertThat(followup.searchContext()).isEqualTo(new LocalAiSearchContext(cafe.getPublicId(), "카페", "성수", date.toString(), 3, "18:00", "21:00"));
        }
    }
}
