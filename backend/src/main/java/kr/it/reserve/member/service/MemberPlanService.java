package kr.it.reserve.member.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.ZoneOffset;

@Service
@RequiredArgsConstructor
public class MemberPlanService {
    private static final int FREE_STORE_LIMIT = 5;
    private static final int PRO_STORE_LIMIT = 20;
    private final MemberRepository members;
    private final StoreCounts stores;

    public interface StoreCounts {
        long countByOwnerIdAndDeletedAtIsNull(Long ownerId);
    }

    @org.springframework.beans.factory.annotation.Value("${reserve.business-plan.enabled:false}")
    private boolean enabled;

    public boolean enabled() {
        return enabled;
    }

    public record Plan(boolean business, boolean pro, Instant proUntil, long registeredStores, Integer storeLimit,
                       boolean unlimitedStoreRegistration, int freeStoreLimit, int proStoreLimit, boolean publicBadgesVisible,
                       @JsonInclude(JsonInclude.Include.NON_NULL) PublicBadgePreference publicBadgePreference, MemberBadges badges) {}

    @Transactional(readOnly = true)
    public Plan get(Long memberId) {
        requireAvailable();
        Member member = members.findByIdAndDeletedAtIsNull(memberId).orElseThrow(MemberPlanService::unavailable);
        return describe(member);
    }

    @Transactional
    public Plan changeBadgeVisibility(Long memberId, boolean visible) {
        requireAvailable();
        Member member = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        if (member.isSuspended()) throw unavailable();
        member.setPublicBadgesVisible(visible);
        return describe(member);
    }

    @Transactional
    public Plan changeBadgePreference(Long memberId, PublicBadgePreference preference) {
        requireAvailable();
        Member member = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        if (member.isSuspended()) throw unavailable();
        if (MemberBadges.preferenceFor(member, Instant.now()) == null) {
            throw new BusinessException("사업자 인증과 프로 이용 자격을 확인해주세요.", HttpStatus.CONFLICT);
        }
        member.setPublicBadgePreference(preference);
        return describe(member);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Member ownerForRegistration(Long memberId) {
        // 동일 사업자의 동시 등록은 회원 행 잠금 뒤에 한도를 읽고 저장한다.
        Member owner = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        if (owner.isSuspended() || owner.getRole() != Role.BUSINESS && owner.getRole() != Role.ADMIN) throw unavailable();
        if (owner.getRole() == Role.BUSINESS) {
            int limit = owner.hasPro(Instant.now()) ? PRO_STORE_LIMIT : FREE_STORE_LIMIT;
            if (stores.countByOwnerIdAndDeletedAtIsNull(memberId) >= limit) {
                throw new BusinessException("현재 요금제에서는 가게를 " + limit + "곳까지 등록할 수 있어요.", HttpStatus.CONFLICT);
            }
        }
        return owner;
    }

    private Plan describe(Member member) {
        boolean unlimited = member.getRole() == Role.ADMIN && !member.isSuspended();
        boolean business = unlimited || member.getRole() == Role.BUSINESS && !member.isSuspended();
        Instant now = Instant.now();
        boolean pro = member.hasPro(now);
        Instant until = member.getBusinessProUntil() == null ? null : member.getBusinessProUntil().toInstant(ZoneOffset.UTC);
        Integer limit = unlimited ? null : business ? pro ? PRO_STORE_LIMIT : FREE_STORE_LIMIT : 0;
        return new Plan(business, pro, until, business ? stores.countByOwnerIdAndDeletedAtIsNull(member.getId()) : 0,
                limit, unlimited, FREE_STORE_LIMIT, PRO_STORE_LIMIT, member.isPublicBadgesVisible(),
                MemberBadges.preferenceFor(member, now), MemberBadges.visibleFor(member, now));
    }

    private void requireAvailable() {
        if (!enabled) throw new BusinessException("요금제 관리를 사용할 수 없어요.", HttpStatus.NOT_FOUND);
    }

    private static BusinessException unavailable() {
        return new BusinessException("이 계정으로 요청을 처리할 수 없어요.", HttpStatus.FORBIDDEN);
    }
}
