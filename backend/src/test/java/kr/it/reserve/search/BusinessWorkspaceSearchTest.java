package kr.it.reserve.search;

import jakarta.persistence.EntityManager;
import kr.it.reserve.advertisement.entity.AdType;
import kr.it.reserve.advertisement.entity.Advertisement;
import kr.it.reserve.advertisement.search.BusinessAdSearchReader;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MemberStatus;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.entity.Reservation.ReservationStatus;
import kr.it.reserve.reservation.entity.ReservationNoShowRecord;
import kr.it.reserve.reservation.entity.StoreBookingRestriction;
import kr.it.reserve.reservation.search.BusinessReservationSearchReader;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.waiting.entity.WaitingEntry;
import kr.it.reserve.waiting.entity.WaitingStatus;
import kr.it.reserve.waiting.search.BusinessWaitingSearchReader;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;

import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@DataJpaTest(showSql = false, properties = "spring.datasource.driver-class-name=org.h2.Driver")
@Import({ BusinessReservationSearchReader.class, BusinessWaitingSearchReader.class, BusinessAdSearchReader.class })
class BusinessWorkspaceSearchTest {
    @Autowired EntityManager em;
    @Autowired BusinessReservationSearchReader reservations;
    @Autowired BusinessWaitingSearchReader waiting;
    @Autowired BusinessAdSearchReader ads;
    private BusinessWorkspaceSearch search;
    private Member owner;
    private Member customer;
    private Store store;

    @BeforeEach
    void setUp() {
        // 합성 행과 실제 조회를 한 테스트 트랜잭션에서 실행하고 함께 롤백해요.
        search = new BusinessWorkspaceSearch(reservations, waiting, ads);
        owner = member(Role.BUSINESS, "사업자");
        customer = member(Role.USER, "합성 고객%_!");
        store = store(owner, "합성 매장", false);
    }

    @Test
    void everyPanelReturnsOneStoreAndKeepsCustomerDataOutOfTheLinkAndPreview() {
        var other = member(Role.ADMIN, "관리자");
        var adminStore = store(other, "합성 타인", false);
        var deleted = store(owner, "합성 폐업", false);
        deleted.softDelete();
        for (var shop : List.of(store, adminStore, deleted, store(owner, "합성 공간", true))) populate(shop);
        booking(store, ReservationStatus.NO_SHOW);
        var results = groups(owner);
        assertThat(results).allSatisfy(items -> assertThat(items).singleElement().satisfies(item -> {
            assertThat(item.id()).isEqualTo(store.getId());
            assertThat(item.title()).isEqualTo(store.getName());
            assertThat(item.toString()).doesNotContain(customer.getName(), customer.getEmail(), "비공개 요청", "대기자");
        }));
        assertThat(results.stream().map(group -> group.getFirst().path())).containsExactly(
                "/business?tab=reservations&reservationStore=" + store.getId(),
                "/business?tab=customers&customerStore=" + store.getId(),
                "/business?tab=no-show&noShowStore=" + store.getId() + "&noShowStatus=NO_SHOW",
                "/business?tab=no-show&noShowSection=members&noShowMemberStore=" + store.getId(),
                "/business?tab=waiting&waitingStore=" + store.getId() + "&waitingStatus=all",
                "/business?tab=ads&advertisementStore=" + store.getId());
        assertThat(groups(other)).allSatisfy(items ->
                assertThat(items).extracting(SearchResponse.Item::id).containsExactly(adminStore.getId()));
        booking(store, ReservationStatus.UNCONFIRMED);
        assertThat(search.noShows(query("합성"), owner.getId())).singleElement()
                .satisfies(item -> assertThat(item.path()).endsWith("&noShowStatus=UNCONFIRMED"));
    }

    @Test
    void checksCurrentRoleTermsSuspensionAndWithdrawalInEveryRead() {
        populate(store);
        owner.setRole(Role.USER);
        assertThat(groups(owner)).allSatisfy(items -> assertThat(items).isEmpty());
        owner.setRole(Role.BUSINESS);
        owner.setTermsAgreed(false);
        assertThat(groups(owner)).allSatisfy(items -> assertThat(items).isEmpty());
        owner.setTermsAgreed(true);
        owner.setStatus(MemberStatus.SUSPENDED);
        assertThat(groups(owner)).allSatisfy(items -> assertThat(items).isEmpty());
        owner.setStatus(MemberStatus.ACTIVE);
        owner.setDeletedAt(ServiceTime.now());
        assertThat(groups(owner)).allSatisfy(items -> assertThat(items).isEmpty());
    }

    @Test
    void expiredPrivateFieldsAndDeletedRowsCannotBeFoundThroughStoreOrMemberFilters() {
        var old = booking(store, ReservationStatus.NO_SHOW);
        old.setUsageEndsAt(ServiceTime.now().minusDays(31));
        em.persist(new StoreBookingRestriction(store.getId(), customer.getId(), ServiceTime.now().plusDays(1), "합성 사유"));
        var id = owner.getId();
        for (var term : List.of(customer.getName(), customer.getEmail(), "비공개 요청")) {
            assertThat(search.reservations(query(term), id)).isEmpty();
            assertThat(search.noShows(query(term), id)).isEmpty();
        }
        assertThat(search.customers(query(customer.getName()), id)).isEmpty();
        assertThat(search.noShowMembers(query(customer.getId().toString()), id)).isEmpty();
        assertThat(search.reservations(query(old.getReservationCode()), id)).hasSize(1);
        old.softDelete();
        assertThat(search.reservations(query(store.getName()), id)).isEmpty();
        advertisement(store).softDelete();
        assertThat(search.ads(query(store.getName()), id)).isEmpty();
        booking(store, ReservationStatus.NO_SHOW);
        customer.setDeletedAt(ServiceTime.now());
        assertThat(search.customers(query(customer.getName()), id)).isEmpty();
        assertThat(search.noShowMembers(query(customer.getName()), id)).isEmpty();
    }

    @Test
    void restoresLegacyEndTimeAndHonorsNoShowCorrectionsAndLiteralWildcards() {
        var record = booking(store, ReservationStatus.NO_SHOW);
        var id = owner.getId();
        assertThat(search.customers(query(customer.getId().toString()), id)).hasSize(1);
        assertThat(search.noShowMembers(query(customer.getId().toString()), id)).hasSize(1);
        for (var keyword : List.of("%_!", "고객%_!")) {
            assertThat(search.reservations(query(keyword), id)).hasSize(1);
            assertThat(search.customers(query(keyword), id)).hasSize(1);
            assertThat(search.noShowMembers(query(keyword), id)).hasSize(1);
        }
        assertThat(search.customers(query("고객_"), id)).isEmpty();
        assertThat(search.noShows(query("고객_"), id)).isEmpty();
        assertThat(search.noShowMembers(query("고객_"), id)).isEmpty();
        var event = new ReservationNoShowRecord(record.getId(), customer.getId(), store.getId(), ServiceTime.now().minusDays(1));
        em.persist(event);
        assertThat(search.noShowMembers(query(customer.getName()), id)).hasSize(1);
        event.correct(ServiceTime.now());
        assertThat(search.noShowMembers(query(customer.getName()), id)).isEmpty();
        record.setReservationDate(ServiceTime.today().minusDays(31));
        assertThat(search.customers(query(customer.getName()), id)).isEmpty();
        record.setReservationDate(ServiceTime.today().minusDays(30));
        store.setBookingType(Store.BookingType.DAY);
        assertThat(search.customers(query(customer.getName()), id)).hasSize(1);
    }

    @Test
    void matchesTheWaitingBoardWindowAndNameFallback() {
        var start = ServiceTime.today().atStartOfDay(ServiceTime.ZONE).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
        var previous = entry(store, 8, "어제 종료");
        previous.changeStatus(WaitingStatus.CANCELLED, start.minusSeconds(1));
        var today = entry(store, 9, "오늘 종료");
        today.changeStatus(WaitingStatus.CANCELLED, start);
        entry(store, 10, null);
        assertThat(search.waiting(query("어제 종료"), owner.getId())).isEmpty();
        assertThat(search.waiting(query("9번 오늘"), owner.getId())).hasSize(1);
        assertThat(search.waiting(query("10번 이름 미입력"), owner.getId())).hasSize(1);
        assertThat(search.waiting(query("%_"), owner.getId())).isEmpty();
    }

    @Test
    void appliesLookaheadLimitAfterOwnershipAndStoreGrouping() {
        for (int i = 0; i < 8; i++) populate(store(owner, "합성 가게 " + i, false));
        populate(store);
        populate(store(member(Role.BUSINESS, "다른 사업자"), "합성 제외", false));
        assertThat(groups(owner)).allSatisfy(group -> {
            assertThat(group).hasSize(6);
            assertThat(group).extracting(SearchResponse.Item::id).doesNotHaveDuplicates();
            assertThat(group).extracting(SearchResponse.Item::title).doesNotContain("합성 제외");
        });
    }

    private List<List<SearchResponse.Item>> groups(Member actor) {
        var id = actor.getId();
        var input = query("합성");
        return List.of(search.reservations(input, id), search.customers(input, id), search.noShows(input, id),
                search.noShowMembers(input, id), search.waiting(input, id), search.ads(input, id));
    }

    private SearchQuery query(String term) { return SearchQuery.from(term, 5); }

    private void populate(Store shop) {
        booking(shop, ReservationStatus.NO_SHOW);
        entry(shop, 1, "합성 대기자");
        advertisement(shop);
    }

    private Member member(Role role, String name) {
        var row = Member.builder().name(name).email(UUID.randomUUID() + "@example.test").termsAgreed(true).role(role).build();
        em.persist(row);
        return row;
    }

    private Store store(Member actor, String name, boolean personal) {
        var row = Store.builder().owner(actor).name(name).personalRegistration(personal).build();
        em.persist(row);
        return row;
    }

    private Reservation booking(Store shop, ReservationStatus status) {
        var row = Reservation.builder().store(shop).member(customer).reservationDate(ServiceTime.today().minusDays(1))
                .reservationTime(LocalTime.NOON).guestCount(1).status(status).specialRequest("비공개 요청")
                .reservationCode("R-" + UUID.randomUUID().toString().substring(0, 8)).build();
        em.persist(row);
        return row;
    }

    private WaitingEntry entry(Store shop, int number, String name) {
        var row = WaitingEntry.create(shop.getId(), ServiceTime.today().minusDays(1), number, name, 1,
                UUID.randomUUID().toString(), ServiceTime.now().minusDays(2));
        em.persist(row);
        return row;
    }

    private Advertisement advertisement(Store shop) {
        var row = Advertisement.builder().store(shop).adType(AdType.BADGE).merchantUid(UUID.randomUUID().toString())
                .startDate(ServiceTime.today()).endDate(ServiceTime.today()).amount(100).build();
        em.persist(row);
        return row;
    }
}
