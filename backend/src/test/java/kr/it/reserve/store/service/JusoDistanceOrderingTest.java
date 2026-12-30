package kr.it.reserve.store.service;

import jakarta.persistence.EntityManager;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import kr.it.reserve.store.repository.StoreSearchSpecification.DistanceBand;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

@SpringBootTest(properties = "spring.jpa.properties.hibernate.session_factory.statement_inspector="
        + "kr.it.reserve.store.service.JusoDistanceOrderingTest$BindingCheck")
@Transactional
class JusoDistanceOrderingTest {
    // 합성 쿼리의 바인딩 여부만 확인하고 SQL이나 인수를 보관하지 않는다.
    public static class BindingCheck implements org.hibernate.resource.jdbc.spi.StatementInspector {
        static final ThreadLocal<java.util.Set<String>> checks = new ThreadLocal<>();

        @Override public String inspect(String sql) {
            var result = checks.get();
            if (result != null && sql.contains("cos(") && sql.contains("radians(")) {
                String shape = sql.replaceAll("(?i)cast\\(\\? as [a-z0-9_]+(?:\\([0-9, ]+\\))?\\)", "?");
                result.add("distance");
                if (java.util.regex.Pattern.compile("(?<![\\w.])\\d+\\.\\d{3,}").matcher(shape).find()) result.add("literal");
                if (!shape.contains("between ? and ?")) result.add("unbound bounds");
                if (!shape.matches("(?s).*longitude\\s*-\\s*\\?.*")) result.add("unbound longitude");
                if (!shape.matches("(?s).*then \\? .*radians\\(.*")) result.add("unbound band");
            }
            return sql;
        }
    }

    @Autowired EntityManager em;
    @Autowired StoreRepository stores;
    @Autowired ApplicationContext context;

    @Test
    void noIndexIsStartedByDefault() {
        assertThat(context.getBeansOfType(JusoDistanceIndex.class)).isEmpty();
    }

    @Test
    void mixedPagesExcludeIncompleteAndPrivateRowsAndBreakTiesById() {
        var index = mock(JusoDistanceIndex.class);
        var directory = new StoreDirectory(stores, null, false, null, index);
        var owner = Member.builder().name("합성").email("mixed@example.test").role(Role.BUSINESS).build();
        em.persist(owner);
        var legacy = Store.builder().owner(owner).name("가상거리 기존").latitude(37.001).longitude(127.0).build();
        var first = synthetic(owner, "A", false);
        var second = synthetic(owner, "B", false);
        var missing = synthetic(owner, "C", false);
        var partial = synthetic(owner, "D", false);
        partial.setLongitude(127.0);
        var personal = synthetic(owner, "E", true);
        var deleted = synthetic(owner, "F", false);
        deleted.setDeletedAt(java.time.LocalDateTime.now());
        var invalid = synthetic(owner, "G", false);
        for (var store : List.of(legacy, first, second, missing, partial, personal, deleted, invalid)) em.persist(store);
        em.flush();
        when(index.bands(37, 127)).thenReturn(List.of(band(first, 1), band(second, 1), band(partial, 1),
                band(personal, 1), band(deleted, 1), band(invalid, Double.NaN), band(invalid, -1),
                band(invalid, Double.POSITIVE_INFINITY)));
        BindingCheck.checks.set(new java.util.LinkedHashSet<>());
        Page<StoreResponse> page;
        try {
            page = directory.search("가상거리", "distance", PageRequest.of(0, 2, Sort.by("id")), 37.0, 127.0, null, null);
            assertThat(BindingCheck.checks.get()).containsExactly("distance");
        } finally {
            BindingCheck.checks.remove();
        }
        assertThat(page.getTotalElements()).isEqualTo(3);
        assertThat(page.getContent()).extracting(StoreResponse::getId).containsExactly(legacy.getId(), second.getId());
        assertThat(distance(directory, 2).getContent()).extracting(StoreResponse::getId).containsExactly(first.getId());
        assertThat(distance(directory, 3).getContent()).isEmpty();
        first.setName("가상거리 a");
        second.setAddress("가상로 12 ");
        assertThat(distance(directory, 0).getTotalElements()).isOne();
        second.setAddress("가상로 12");
        second.setLatitude(37.2);
        second.setLongitude(127.0);
        assertThat(distance(directory, 1).getContent()).extracting(StoreResponse::getId).containsExactly(second.getId());
        when(index.bands(37, 127)).thenReturn(List.of());
        assertThat(distance(directory, 0).getTotalElements()).isEqualTo(2);
    }

    private static Store synthetic(Member owner, String name, boolean personal) {
        return Store.builder().owner(owner).name("가상거리 " + name).address("가상로 12").zipCode("01234")
                .personalRegistration(personal).build();
    }

    private static DistanceBand band(Store store, double km) {
        return new DistanceBand(store.getPublicId(), store.getName(), store.getAddress(), store.getZipCode(), km);
    }

    @Test
    void reviewedBandsParticipateInTheSameOrderingAndCountWithoutPersistingCoordinates() {
        var index = mock(JusoDistanceIndex.class);
        var directory = new StoreDirectory(stores, null, false, null, index);
        Member owner = Member.builder().name("합성").email("distance-review@example.test").role(Role.BUSINESS).build();
        em.persist(owner);
        Store near = Store.builder().owner(owner).name("가상거리 가까움").latitude(37.001).longitude(127.0).build();
        Store far = Store.builder().owner(owner).name("가상거리 멂").latitude(37.2).longitude(127.0).build();
        Store reviewed = Store.builder().owner(owner).name("가상거리 검토").address("가상로 12").zipCode("01234").build();
        Store other = Store.builder().owner(owner).name("가상거리 다른점포").address("가상로 12").zipCode("01234").build();
        for (var store : List.of(near, far, reviewed, other)) em.persist(store);
        em.flush();
        assertThat(directory.search("가상거리", "recent", PageRequest.of(0, 10), 37.0, 127.0, null, null)
                .getTotalElements()).isEqualTo(4);
        verifyNoInteractions(index);
        when(index.bands(37, 127)).thenReturn(List.of(new DistanceBand(reviewed.getPublicId(), reviewed.getName(),
                reviewed.getAddress(), reviewed.getZipCode(), 5)));

        var order = List.of(near, reviewed, far);
        for (int page = 0; page < order.size(); page++) {
            var result = distance(directory, page);
            assertThat(result.getTotalElements()).isEqualTo(3);
            assertThat(result.getContent()).extracting(StoreResponse::getId).containsExactly(order.get(page).getId());
            if (page == 1) {
                assertThat(result.getContent().getFirst().getLatitude()).isNull();
                assertThat(result.getContent().getFirst().getLongitude()).isNull();
            }
        }
        assertThat(directory.search("일치하지않는이름", "distance", PageRequest.of(0, 10), 37.0, 127.0, null, null)
                .getTotalElements()).isZero();
        em.refresh(reviewed);
        assertThat(reviewed.getLatitude()).isNull();
        assertThat(reviewed.getLongitude()).isNull();
        reviewed.setAddress("가상로 13");
        assertThat(distance(directory, 0).getTotalElements()).isEqualTo(2);
        reviewed.setAddress("가상로 12");
        reviewed.setZipCode("99999");
        assertThat(distance(directory, 0).getTotalElements()).isEqualTo(2);
        reviewed.setZipCode("01234");
        reviewed.setName("가상거리 새점포");
        assertThat(distance(directory, 0).getTotalElements()).isEqualTo(2);
        reviewed.setName("가상거리 검토");
        reviewed.setStatus(StoreStatus.BANNED);
        assertThat(distance(directory, 0).getTotalElements()).isEqualTo(2);
    }

    private Page<StoreResponse> distance(StoreDirectory directory, int page) {
        em.flush();
        return directory.search("가상거리", "distance", PageRequest.of(page, 1), 37.0, 127.0, null, null);
    }
}
