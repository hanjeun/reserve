package kr.it.reserve.search;

import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.search.WorkspaceSearchAccess;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class WorkspaceSearchService {
    private final WorkspaceSearchAccess access;
    private final AdminWorkspaceSearch admin;
    private final BusinessWorkspaceSearch business;
    private final SearchService results;
    private final SearchMetrics metrics;

    public SearchResponse search(Member viewer, String keyword, String scope) {
        if (viewer == null || viewer.getId() == null || viewer.isDeleted() || viewer.isSuspended()
                || !viewer.isTermsAgreed() || !(viewer.isAdmin() || viewer.isBusiness())) throw forbidden();
        var query = SearchQuery.from(keyword, 5);
        if (query.keyword().codePointCount(0, query.keyword().length()) < 2
                || scope == null || !Set.of("all", "admin", "mail", "business").contains(scope))
            throw new BusinessException("검색 범위와 두 글자 이상의 검색어를 확인해주세요.", HttpStatus.BAD_REQUEST);

        Long ownerId = viewer.getId();
        Role role = viewer.getRole();
        boolean managing = role == Role.ADMIN;
        if (!managing && ("admin".equals(scope) || "mail".equals(scope))) throw forbidden();
        // 각 그룹은 독립된 트랜잭션을 사용하므로 조회 도중 권한을 잃은 응답도 폐기해요.
        if (!access.allowed(ownerId, role)) throw forbidden();
        List<SearchResponse.Group> groups = new ArrayList<>();
        if (managing && !"business".equals(scope)) {
            groups.add(results.group("receivedMail", "받은 메일", query, () -> admin.received(query)));
            groups.add(results.group("sentMail", "보낸 메일", query, () -> admin.sent(query)));
            groups.add(results.group("adminInquiries", "문의 관리", query, () -> admin.inquiries(query)));
            if (!"mail".equals(scope)) {
                groups.add(results.group("adminMembers", "회원 관리", query, () -> admin.members(query)));
                groups.add(results.group("adminStores", "가게 관리", query, () -> admin.stores(query)));
                groups.add(results.group("adminReservations", "전체 예약", query, () -> admin.reservations(query)));
                groups.add(results.group("verifications", "사업자 인증", query, () -> admin.verifications(query)));
                groups.add(results.group("adminAds", "전체 광고", query, () -> admin.ads(query)));
            }
        }
        if ("all".equals(scope) || "business".equals(scope)) {
            groups.add(results.group("ownerReservations", "내 가게 예약", query, () -> business.reservations(query, ownerId)));
            groups.add(results.group("customers", "고객 관리", query, () -> business.customers(query, ownerId)));
            groups.add(results.group("noShows", "노쇼 관리", query, () -> business.noShows(query, ownerId)));
            groups.add(results.group("noShowMembers", "노쇼 회원", query, () -> business.noShowMembers(query, ownerId)));
            groups.add(results.group("ownerWaiting", "내 가게 웨이팅", query, () -> business.waiting(query, ownerId)));
            groups.add(results.group("ownerAds", "내 가게 광고", query, () -> business.ads(query, ownerId)));
        }
        if (!access.allowed(ownerId, role)) throw forbidden();
        metrics.response("workspace", groups);
        return new SearchResponse(query.keyword(), List.copyOf(groups));
    }

    private MemberException forbidden() {
        return new MemberException("검색 권한을 확인해주세요.", HttpStatus.FORBIDDEN);
    }
}
