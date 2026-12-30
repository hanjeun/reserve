package kr.it.reserve.store;

import jakarta.persistence.EntityManager;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.store.dto.StoreCreateRequest;
import kr.it.reserve.store.dto.StoreUpdateRequest;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:personal_store", "reserve.business-plan.enabled=false"})
class PersonalStoreRegistrationTest {
    @Autowired EntityManager entities;
    @Autowired StoreService stores;
    @Autowired TransactionTemplate transactions;

    @Test
    void personalRegistrationRequiresCompatibleRecoveryInProduction(@TempDir Path directory) throws IOException {
        var repository = org.mockito.Mockito.mock(MemberRepository.class);
        var plans = new MemberPlanService(repository, ignored -> 0L, null, null);
        var marker = directory.resolve("space-privacy-v1");
        org.springframework.test.util.ReflectionTestUtils.setField(plans, "registrationMarker", marker.toString());
        var owner = Member.builder().role(Role.USER).termsAgreed(true).build();
        org.mockito.Mockito.when(repository.findActiveByIdForUpdate(7L)).thenReturn(Optional.of(owner));
        assertThatThrownBy(() -> plans.ownerForRegistration(7L)).isInstanceOf(BusinessException.class)
                .hasMessageContaining("무료 공간 등록을 준비");
        Files.createFile(marker);
        assertThat(plans.ownerForRegistration(7L)).isSameAs(owner);
        Files.delete(marker);
        assertThatThrownBy(() -> plans.ownerForRegistration(7L)).isInstanceOf(BusinessException.class);
    }

    private Member user() {
        var user = Member.builder().name("공간 운영 예시").email(UUID.randomUUID() + "@example.invalid")
                .termsAgreed(true).role(Role.USER).build();
        entities.persist(user);
        return user;
    }

    private StoreCreateRequest freeSpace() {
        var request = new StoreCreateRequest();
        request.setName("예시 모임 공간");
        request.setServiceDomain("POPUP");
        request.setCategory("공간");
        request.setAddress("공간 예시 주소");
        request.setAutoApprovalEnabled(true);
        request.setAutoCompletionEnabled(true);
        request.setEmailNotificationEnabled(false);
        request.setNoShowDeposit(0);
        request.setWaitingIntakeMode("OFF");
        return request;
    }

    @Test @Transactional
    void storeCanOpenWithAnAddressBeforeCoordinatesAreAvailable() {
        var owner = user();
        owner.setRole(Role.BUSINESS);
        var request = freeSpace();
        request.setAddress("도로명 검증로 1");
        request.setAddressDetail("검증관");
        request.setZipCode("01234");
        var id = stores.createStore(request, owner).getId();
        entities.flush();
        entities.clear();
        var saved = entities.find(Store.class, id);
        assertThat(saved.getAddress()).isEqualTo("도로명 검증로 1");
        assertThat(saved.getAddressDetail()).isEqualTo("검증관");
        assertThat(saved.getZipCode()).isEqualTo("01234");
        assertThat(saved.getLatitude()).isNull();
        assertThat(saved.getLongitude()).isNull();
    }

    @Test @Transactional
    void canCreateEditCloseAndRegisterAgainWithoutBusinessPrivileges() {
        Member owner = user();
        var created = stores.createStore(freeSpace(), owner);
        assertThat(created.isPersonalRegistration()).isTrue();
        assertThat(created.isVerifiedBusiness()).isFalse();
        entities.flush();
        entities.clear();
        Store saved = entities.find(Store.class, created.getId());
        assertThat(saved.isPersonalRegistration()).isTrue();
        assertThat(saved.getOwner().getRole()).isEqualTo(Role.USER);
        assertThat(saved.getNoShowDeposit()).isZero();
        assertThat(saved.getAutoApprovalEnabled()).isTrue();
        assertThat(saved.getEmailNotificationEnabled()).isFalse();
        var edit = new StoreUpdateRequest();
        edit.setName("독서 모임 공간");
        stores.updateStore(saved.getId(), edit, owner);
        assertThat(stores.getStoreForEdit(saved.getId(), owner).getName()).isEqualTo("독서 모임 공간");
        assertThat(stores.getClosureReadiness(saved.getId(), owner).canClose()).isTrue();
        stores.deleteStore(saved.getId(), owner);
        assertThat(stores.createStore(freeSpace(), owner).getId()).isNotEqualTo(saved.getId());
    }

    @Test @Transactional
    void formerBusinessCannotEditOrCloseCommercialStore() {
        Member owner = user();
        owner.setRole(Role.BUSINESS);
        Long id = stores.createStore(freeSpace(), owner).getId();
        owner.setRole(Role.USER);
        assertThatThrownBy(() -> stores.getStoreForEdit(id, owner)).isInstanceOf(StoreException.class);
        assertThatThrownBy(() -> stores.updateStore(id, new StoreUpdateRequest(), owner)).isInstanceOf(StoreException.class);
        assertThatThrownBy(() -> stores.deleteStore(id, owner)).isInstanceOf(StoreException.class);
        assertThatThrownBy(() -> stores.createStore(freeSpace(), owner)).isInstanceOf(BusinessException.class);
    }

    @Test @Transactional
    void becomingBusinessDoesNotCertifyAPersonalSpace() {
        Member owner = user();
        Long id = stores.createStore(freeSpace(), owner).getId();
        owner.setRole(Role.BUSINESS);
        owner.setPublicBadgesVisible(true);
        assertThat(stores.getStoreForEdit(id, owner).isVerifiedBusiness()).isFalse();
        assertThatThrownBy(() -> stores.getStoreStatistics(id, owner, "7d")).isInstanceOf(StoreException.class);
    }

    @Test @Transactional
    void cannotAccessAnotherPersonsSpaceOrDisableApproval() {
        Member owner = user();
        Long id = stores.createStore(freeSpace(), owner).getId();
        Member other = user();
        assertThatThrownBy(() -> stores.getStoreForEdit(id, other)).isInstanceOf(StoreException.class);
        assertThatThrownBy(() -> stores.deleteStore(id, other)).isInstanceOf(StoreException.class);
        assertThatThrownBy(() -> stores.toggleAutoApproval(id, false, owner)).isInstanceOf(StoreException.class);
    }

    @ParameterizedTest @Transactional
    @ValueSource(strings = {"deposit", "waiting", "approval", "mail", "category", "domain", "reservation", "completion", "late"})
    void rejectsRestrictedSettingsAtCreationAndAfterRoleChange(String field) {
        Member owner = user();
        var request = freeSpace();
        var edit = new StoreUpdateRequest();
        switch (field) {
            case "deposit" -> { request.setNoShowDeposit(5000); edit.setNoShowDeposit(5000); }
            case "waiting" -> { request.setWaitingIntakeMode("BOTH"); edit.setWaitingIntakeMode("BOTH"); }
            case "approval" -> { request.setAutoApprovalEnabled(false); edit.setAutoApprovalEnabled(false); }
            case "mail" -> { request.setEmailNotificationEnabled(true); edit.setEmailNotificationEnabled(true); }
            case "category" -> { request.setCategory("식당"); edit.setCategory("식당"); }
            case "domain" -> { request.setServiceDomain("FOOD"); edit.setServiceDomain("FOOD"); }
            case "reservation" -> { request.setReservationEnabled(false); edit.setReservationEnabled(false); }
            case "completion" -> { request.setAutoCompletionEnabled(false); edit.setAutoCompletionEnabled(false); }
            case "late" -> { request.setAllowLatePayment(true); edit.setAllowLatePayment(true); }
            default -> throw new AssertionError();
        }
        assertThatThrownBy(() -> stores.createStore(request, owner)).isInstanceOf(StoreException.class);
        Long id = stores.createStore(freeSpace(), owner).getId();
        owner.setRole(Role.BUSINESS);
        assertThatThrownBy(() -> stores.updateStore(id, edit, owner)).isInstanceOf(StoreException.class);
    }

    @Test
    void concurrentRequestsOnlyTakeOneSlotWithPlansDisabled() throws Exception {
        Member owner = transactions.execute(status -> user());
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> register(start, owner));
            var second = pool.submit(() -> register(start, owner));
            start.countDown();
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(HttpStatus.CREATED, HttpStatus.CONFLICT);
        }
        assertThat(stores.getMyStores(owner)).hasSize(1);
    }

    private HttpStatus register(CountDownLatch start, Member owner) throws Exception {
        start.await();
        try {
            stores.createStore(freeSpace(), owner);
            return HttpStatus.CREATED;
        } catch (BusinessException denied) {
            return denied.getStatus();
        }
    }
}
