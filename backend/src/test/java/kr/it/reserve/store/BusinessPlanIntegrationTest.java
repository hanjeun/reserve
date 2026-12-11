package kr.it.reserve.store;

import jakarta.persistence.EntityManager;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.entity.Reservation.ReservationStatus;
import kr.it.reserve.search.SearchFilter;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreCreateRequest;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.dto.StoreStatisticsResponse;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.function.Consumer;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:business_plan_contract", "reserve.business-plan.enabled=true"})
class BusinessPlanIntegrationTest {
    @Autowired EntityManager entities;
    @Autowired MemberPlanService plans;
    @Autowired StoreService stores;
    @Autowired SearchService search;
    @Autowired PlatformTransactionManager transactions;

    @Test
    void concurrentCreationsCannotBothTakeTheLastFreeSlot() throws Exception {
        Member owner = new TransactionTemplate(transactions).execute(status -> {
            var account = owner("concurrent", false);
            for (int i = 0; i < 4; i++) seedStore(account, "등록 " + i);
            return account;
        });
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var first = workers.submit(() -> registerAfter(start, owner, "동시 등록 1"));
            var second = workers.submit(() -> registerAfter(start, owner, "동시 등록 2"));
            start.countDown();
            assertThat(new boolean[] { first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS) })
                    .containsExactlyInAnyOrder(true, false);
        }
        assertThat(plans.get(owner.getId()).registeredStores()).isEqualTo(5);
    }

    @Test @Transactional
    void proRegistrationStopsAtTwenty() {
        var owner = owner("pro", true);
        for (int i = 0; i < 19; i++) seedStore(owner, "등록 " + i);
        assertThat(stores.createStore(request("스무 번째"), owner).isVerifiedBusiness()).isTrue();
        assertThat(plans.get(owner.getId()).registeredStores()).isEqualTo(20);
        assertThatThrownBy(() -> stores.createStore(request("스물한 번째"), owner))
                .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test @Transactional
    void expiredProKeepsStoresButStopsNewRegistrations() {
        var owner = owner("expiry", true);
        for (int i = 0; i < 6; i++) seedStore(owner, "등록 " + i);
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).minusSeconds(1));
        var expired = plans.get(owner.getId());
        assertThat(expired.pro()).isFalse();
        assertThat(expired.storeLimit()).isEqualTo(5);
        assertThat(expired.badges()).isEqualTo(new MemberBadges(false, true, false));
        assertThat(stores.getMyStores(owner)).hasSize(6);
        assertThatThrownBy(() -> stores.createStore(request("한도 초과"), owner))
                .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test @Transactional
    void administratorsSeeBusinessPlanAndCanRegisterAboveTheFreeLimit() {
        Member admin = Member.builder().name("admin-plan").email("admin-plan@example.invalid").role(Role.ADMIN).build();
        entities.persist(admin);
        for (int i = 0; i < 5; i++) seedStore(admin, "관리 가게 " + i);

        var plan = plans.get(admin.getId());
        assertThat(plan.business()).isTrue();
        assertThat(plan.pro()).isFalse();
        assertThat(plan.registeredStores()).isEqualTo(5);
        assertThat(plan.unlimitedStoreRegistration()).isTrue();
        assertThat(plan.storeLimit()).isNull();
        assertThat(stores.createStore(request("관리 가게 여섯째"), admin).getId()).isNotNull();
    }

    @Test @Transactional
    void togglingVisibilityDoesNotChangePlanAccess() {
        var owner = owner("badge", true);
        var shop = seedStore(owner, "공개 가게");
        assertThat(StoreResponse.fromPublicEntity(shop).isVerifiedBusiness()).isTrue();
        var hidden = plans.changeBadgeVisibility(owner.getId(), false);
        assertThat(hidden.pro()).isTrue();
        assertThat(hidden.badges()).isNull();
        entities.flush();
        entities.clear();
        assertThat(StoreResponse.fromPublicEntity(entities.find(Store.class, shop.getId())).isVerifiedBusiness()).isFalse();
    }

    @Test @Transactional
    void representativeBadgePersistsAndFollowsEligibilityWithoutRemovingStoreVerification() {
        var owner = owner("badge-choice", true);
        var shop = seedStore(owner, "선택 검증 가게");
        Long ownerId = owner.getId();
        assertThat(plans.get(ownerId).publicBadgePreference()).isEqualTo(PublicBadgePreference.VERIFIED_BUSINESS);
        assertThat(plans.get(ownerId).badges()).isEqualTo(new MemberBadges(false, true, false));
        plans.changeBadgePreference(ownerId, PublicBadgePreference.PRO);
        entities.flush();
        entities.clear();
        assertThat(plans.get(ownerId).publicBadgePreference()).isEqualTo(PublicBadgePreference.PRO);
        assertThat(plans.get(ownerId).badges()).isEqualTo(new MemberBadges(false, false, true));
        assertThat(StoreResponse.fromPublicEntity(entities.find(Store.class, shop.getId())).isVerifiedBusiness()).isTrue();

        assertThat(plans.changeBadgeVisibility(ownerId, false).badges()).isNull();
        assertThat(plans.changeBadgeVisibility(ownerId, true).badges()).isEqualTo(new MemberBadges(false, false, true));
        entities.find(Member.class, ownerId).setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).minusSeconds(1));
        assertThat(plans.get(ownerId).publicBadgePreference()).isNull();
        assertThat(plans.get(ownerId).badges()).isEqualTo(new MemberBadges(false, true, false));
        assertThatThrownBy(() -> plans.changeBadgePreference(ownerId, PublicBadgePreference.PRO))
                .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test @Transactional
    void comparisonOnlyCountsActiveProOwnersStoresAndMatchingDates() {
        var pro = owner("comparison", true);
        var free = owner("foreign", false);
        var first = seedStore(pro, "첫 지점");
        var second = seedStore(pro, "둘째 지점");
        var foreign = seedStore(free, "다른 사업자 지점");
        seedReservation(free, first, ReservationStatus.COMPLETED, 0);
        seedReservation(free, first, ReservationStatus.PENDING, 0);
        seedReservation(free, second, ReservationStatus.COMPLETED, 15);
        seedReservation(free, foreign, ReservationStatus.COMPLETED, 0);
        entities.flush();
        assertThat(stores.getMyStoreComparison(pro, "7d")).containsExactlyInAnyOrder(
                new StoreStatisticsResponse.ComparisonRow(first.getPublicId(), "첫 지점", 2, 1),
                new StoreStatisticsResponse.ComparisonRow(second.getPublicId(), "둘째 지점", 0, 0));
        assertThatThrownBy(() -> stores.getMyStoreComparison(free, "7d"))
                .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void publicSearchUsesTheSameVerificationAsStoreDetails() {
        var fixture = new TransactionTemplate(transactions).execute(status -> {
            Member owner = owner("public-search", true);
            owner.setTermsAgreed(true);
            Store shop = seedStore(owner, "검색 인증");
            var now = java.time.Instant.now();
            owner.setBusinessProUntil(LocalDateTime.ofInstant(now, ZoneOffset.UTC));
            assertThat(owner.hasPro(now)).isFalse();
            assertThat(owner.hasPro(now.minusSeconds(1))).isTrue();
            return new SearchFixture(owner.getId(), shop.getId());
        });

        assertPublicVerification(fixture, true, true);
        changeOwner(fixture, owner -> owner.setPublicBadgesVisible(false));
        assertPublicVerification(fixture, true, false);
        changeOwner(fixture, owner -> {
            owner.setPublicBadgesVisible(true);
            owner.suspend(LocalDateTime.now().plusDays(1), "합성 정지");
        });
        assertPublicVerification(fixture, false, false);
        changeOwner(fixture, owner -> owner.setSuspendedUntil(LocalDateTime.now().minusDays(1)));
        assertPublicVerification(fixture, true, true);
        changeOwner(fixture, owner -> owner.setDeletedAt(LocalDateTime.now()));
        assertPublicVerification(fixture, false, false);
    }

    private record SearchFixture(Long ownerId, Long storeId) {}

    private void changeOwner(SearchFixture fixture, Consumer<Member> update) {
        new TransactionTemplate(transactions).executeWithoutResult(status ->
                update.accept(entities.find(Member.class, fixture.ownerId())));
    }

    private void assertPublicVerification(SearchFixture fixture, boolean searchable, boolean verified) {
        var filter = new SearchFilter("stores", "검색 인증", null, "");
        var result = search.publicSearch("검색 인증", 5, filter).groups().getFirst();
        assertThat(result.error()).isNull();
        if (searchable) {
            assertThat(result.items()).singleElement().satisfies(item -> {
                assertThat(item.id()).isEqualTo(fixture.storeId());
                assertThat(Boolean.TRUE.equals(item.verifiedBusiness())).isEqualTo(verified);
            });
        } else {
            assertThat(result.items()).isEmpty();
        }
        var visible = new TransactionTemplate(transactions).execute(status ->
                MemberBadges.hasVisibleBusinessVerification(entities.find(Member.class, fixture.ownerId())));
        assertThat(visible).isEqualTo(verified);
    }

    private boolean registerAfter(CountDownLatch start, Member owner, String name) throws InterruptedException {
        if (!start.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("Registration start timed out");
        try {
            stores.createStore(request(name), owner);
            return true;
        } catch (BusinessException error) {
            assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT);
            return false;
        }
    }

    private Member owner(String name, boolean pro) {
        Member owner = Member.builder().name(name).email(name + "@example.invalid").role(Role.BUSINESS)
                .businessProUntil(pro ? LocalDateTime.now(ZoneOffset.UTC).plusDays(1) : null).build();
        entities.persist(owner);
        return owner;
    }

    private Store seedStore(Member owner, String name) {
        var store = Store.builder().owner(owner).name(name).build();
        entities.persist(store);
        return store;
    }

    private void seedReservation(Member member, Store store, ReservationStatus status, int daysAgo) {
        entities.persist(Reservation.builder().member(member).store(store).status(status)
                .reservationDate(ServiceTime.today().minusDays(daysAgo)).reservationTime(LocalTime.NOON).guestCount(1).build());
    }

    private static StoreCreateRequest request(String name) {
        var request = new StoreCreateRequest();
        request.setName(name);
        request.setCategory("카페");
        return request;
    }
}
