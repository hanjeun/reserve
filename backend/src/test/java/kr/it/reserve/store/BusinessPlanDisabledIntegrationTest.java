package kr.it.reserve.store;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.store.dto.StoreCreateRequest;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.service.StoreService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.time.LocalDateTime;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:business_plan_disabled",
        "reserve.business-plan.enabled=false", "reserve.public-badges.enabled=false"})
class BusinessPlanDisabledIntegrationTest {
    @Autowired EntityManager entities;
    @Autowired StoreService stores;
    @Autowired MemberPlanService plans;
    @Autowired ObjectMapper json;
    @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping routes;

    @Test @Transactional
    void disabledPolicyKeepsRegistrationAndHidesPublicBadges() {
        var owner = Member.builder().name("비활성 확인").email("disabled-plan@example.invalid").role(Role.BUSINESS)
                .businessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1)).build();
        entities.persist(owner);
        for (int i = 0; i < 20; i++) entities.persist(Store.builder().owner(owner).name("기존 " + i).build());
        var request = new StoreCreateRequest();
        request.setName("기존 등록 방식");
        request.setCategory("카페");
        StoreResponse created = stores.createStore(request, owner);
        assertThat(created.getId()).isNotNull();
        assertThat(json.valueToTree(created).has("verifiedBusiness")).isFalse();
        assertThat(json.valueToTree(new PublicProfile(MemberBadges.visibleFor(owner))).has("badges")).isFalse();
        assertThatThrownBy(() -> plans.get(owner.getId())).isInstanceOfSatisfying(BusinessException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> plans.changeBadgePreference(owner.getId(), PublicBadgePreference.PRO))
                .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThat(owner.isPublicBadgesVisible()).isTrue();
        assertThat(owner.getPublicBadgePreference()).isNull();
    }

    @Test
    void productionContractsHaveNoTestCheckoutOrRefundRoutes() {
        assertThat(routes.getHandlerMethods().keySet().stream().flatMap(mapping -> mapping.getPatternValues().stream()))
                .noneMatch(path -> path.startsWith("/api/member/plan/test-"));
    }

    private record PublicProfile(MemberBadges badges) {}
}
