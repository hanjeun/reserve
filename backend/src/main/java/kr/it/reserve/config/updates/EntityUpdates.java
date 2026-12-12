package kr.it.reserve.config.updates;

import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;

import java.util.Set;

/** 본문 대신 갱신 메타데이터만 전송하며 수신자 정보는 SSE에 직렬화하지 않는다. */
@Component
@RequiredArgsConstructor
public class EntityUpdates {
    public enum Domain { NEWS, WAITING, FEED, COMMENT, LIKE, NOTIFICATION, SYSTEM_NOTIFICATION, SYSTEM_ANNOUNCEMENT, STORE, REVIEW, FAVORITE, RESERVATION, SESSION }
    public enum Operation { CREATED, UPDATED, DELETED, INVALIDATED }
    public enum TargetType { POST, NEWS, COMMENT }
    private static final Set<Domain> PRIVATE_DOMAINS = Set.of(Domain.WAITING, Domain.LIKE,
            Domain.NOTIFICATION, Domain.SYSTEM_NOTIFICATION, Domain.SYSTEM_ANNOUNCEMENT, Domain.FAVORITE, Domain.RESERVATION, Domain.SESSION);

    private final ApplicationEventPublisher events;

    public void recheckSessions(Long memberId) {
        publish(Domain.SESSION, 0L, null, null, Operation.INVALIDATED, false, Set.of(memberId), false);
    }

    public void publish(Domain domain, Long entityId, Long parentId, Long storeId, Operation operation,
                        boolean publiclyVisible, Set<Long> members, boolean administrators) {
        publish(domain, entityId, parentId, storeId, operation, null, publiclyVisible, members, administrators);
    }

    public void publish(Domain domain, Long entityId, Long parentId, Long storeId, Operation operation,
                        TargetType targetType, boolean publiclyVisible, Set<Long> members, boolean administrators) {
        if (domain == null || operation == null || entityId == null || entityId < 0) {
            throw new IllegalArgumentException("An update requires a domain, nonnegative ID and operation");
        }
        if (entityId == 0 && operation != Operation.INVALIDATED) {
            throw new IllegalArgumentException("Only collection invalidations may use ID zero");
        }
        if (publiclyVisible && PRIVATE_DOMAINS.contains(domain)) {
            throw new IllegalArgumentException("Personal updates cannot be public");
        }
        if (domain == Domain.SYSTEM_ANNOUNCEMENT && (entityId != 0 || parentId != null || storeId != null || targetType != null
                || administrators || members != null && !members.isEmpty())) {
            throw new IllegalArgumentException("Announcement updates carry collection invalidation only");
        }
        events.publishEvent(new Change(domain, entityId, parentId, storeId, operation, targetType,
                publiclyVisible, members == null ? Set.of() : Set.copyOf(members), administrators));
    }

    public record Change(Domain domain, Long entityId, Long parentId, Long storeId, Operation operation,
                         TargetType targetType, boolean publiclyVisible, Set<Long> members, boolean administrators) { }

    static boolean publicChange(Change change) {
        return change.publiclyVisible() && !PRIVATE_DOMAINS.contains(change.domain());
    }

    static boolean announcementChange(Change change) {
        return change.domain() == Domain.SYSTEM_ANNOUNCEMENT && change.entityId() == 0
                && change.operation() == Operation.INVALIDATED && change.parentId() == null && change.storeId() == null
                && change.targetType() == null && !change.publiclyVisible() && !change.administrators() && change.members().isEmpty();
    }
}
