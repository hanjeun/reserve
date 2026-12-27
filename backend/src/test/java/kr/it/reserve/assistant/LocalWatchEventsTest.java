package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalReservationWatch.Approval;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.assistant.LocalReservationWatch.View;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationConsentService;
import org.junit.jupiter.api.Test;
import org.springframework.modulith.events.core.DefaultEventPublicationRegistry;
import org.springframework.modulith.events.core.EventPublicationRepository;
import org.springframework.modulith.events.core.PublicationTargetIdentifier;
import org.springframework.modulith.events.core.TargetEventPublication;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** 예약 결과 화면의 상태를 그대로 발행하되 실제 접수와 고객 발송은 실행하지 않아요. */
class LocalWatchEventsTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2031-03-08T08:00:00Z"), ZoneOffset.UTC);
    private static final PublicationTargetIdentifier CARD = PublicationTargetIdentifier.of("watch.card");
    private static final PublicationTargetIdentifier RESULT = PublicationTargetIdentifier.of("watch.result");
    private final MemoryPublications log = new MemoryPublications();
    private final DefaultEventPublicationRegistry registry = new DefaultEventPublicationRegistry(log, CLOCK);
    private final Set<Delivery> effects = new HashSet<>();

    private record Delivery(UUID approval, State state, PublicationTargetIdentifier target) { }

    @Test
    void resubmittingAnUnacknowledgedResultCannotRepeatTheBookingOrTheCompletedListener() {
        var watch = submitted("CONFIRMED", 0);
        var event = watch.view();
        assertThat(event.state()).isEqualTo(State.CONFIRMED);
        assertThat(event.time()).isEqualTo(LocalTime.of(19, 30));
        var published = registry.store(event, Stream.of(CARD, RESULT));
        assertThat(published).hasSize(2);
        registry.markProcessing(event, CARD);
        assertThat(deliver(event, CARD)).isTrue();
        registry.markCompleted(event, CARD);

        // 소비 측 반영 후 완료 기록만 실패한 경우를 재현해요.
        registry.markProcessing(event, RESULT);
        assertThat(deliver(event, RESULT)).isTrue();
        registry.markFailed(event, RESULT);
        assertThat(registry.findIncompletePublications()).extracting(TargetEventPublication::getTargetIdentifier)
                .containsExactly(RESULT);

        var resumed = new DefaultEventPublicationRegistry(log, CLOCK);
        var attempts = new ArrayList<UUID>();
        resumed.processIncompletePublications(publication -> publication.getEvent() instanceof View, publication -> {
            attempts.add(publication.getIdentifier());
            var replay = (View) publication.getEvent();
            assertThat(publication.getTargetIdentifier()).isEqualTo(RESULT);
            assertThat(replay.id()).isEqualTo(watch.approval.id());
            assertThat(watch.claim(replay.time(), CLOCK.instant())).isFalse();
            assertThat(deliver(replay, publication.getTargetIdentifier())).isFalse();
            resumed.markCompleted(replay, RESULT);
        }, null);
        assertThat(attempts).hasSize(1);
        assertThat(resumed.findIncompletePublications()).isEmpty();
        assertThat(log.findCompletedPublications()).hasSize(2);
        resumed.processIncompletePublications(any -> true, item -> attempts.add(item.getIdentifier()), null);
        assertThat(attempts).hasSize(1);
        assertThat(effects).hasSize(2);
    }

    @Test
    void anUnverifiedDepositIsNeverAnnouncedAsAFreeConfirmationAndPendingStaysPending() {
        var suspect = submitted("CONFIRMED", 1000).view();
        var pending = submitted("PENDING", 0).view();
        assertThat(suspect.state()).isEqualTo(State.CHECK_RESULT);
        assertThat(pending.state()).isEqualTo(State.PENDING);
        registry.store(suspect, Stream.of(CARD));
        registry.store(pending, Stream.of(CARD));
        registry.processIncompletePublications(item -> item.getEvent() instanceof View view && view.state() == State.PENDING,
                item -> registry.markCompleted(item.getEvent(), item.getTargetIdentifier()), null);
        assertThat(registry.findIncompletePublications()).extracting(TargetEventPublication::getEvent).containsExactly(suspect);
        assertThat(log.findCompletedPublications()).extracting(TargetEventPublication::getEvent).containsExactly(pending);
    }

    private boolean deliver(View event, PublicationTargetIdentifier target) {
        return effects.add(new Delivery(event.id(), event.state(), target));
    }

    private static LocalReservationWatch submitted(String status, int amount) {
        var now = CLOCK.instant();
        var approval = new Approval(UUID.randomUUID(), 4L, 9L, UUID.randomUUID().toString(), "연습 공방",
                now.atZone(ServiceTime.ZONE).toLocalDate().plusDays(1), LocalTime.of(19, 0), LocalTime.of(20, 0),
                2, now.plusSeconds(300).toEpochMilli(), true, new ReservationConsentService.Proof(true, true, "test", "a".repeat(64)));
        approval.validate(4L, now);
        var watch = new LocalReservationWatch(approval, "test-device", "127.0.0.1", 2L);
        var slot = approval.firstAvailable(List.of(new SlotAvailabilityResponse("19:15", true, 1),
                new SlotAvailabilityResponse("19:30", true, 2)), now);
        assertThat(watch.claim(slot, now)).isTrue();
        var response = ReservationResponse.builder().id(41L).memberId(4L).storeId(9L)
                .storePublicId(approval.publicId()).reservationDate(approval.date()).reservationTime(slot)
                .guestCount(2).depositAmount(amount).depositPaid(false).status(status).build();
        watch.finish(approval.verify(response, slot));
        return watch;
    }

    private static final class MemoryPublications implements EventPublicationRepository {
        private final Map<UUID, TargetEventPublication> rows = new ConcurrentHashMap<>();
        private final Set<UUID> resubmitting = ConcurrentHashMap.newKeySet();

        @Override public TargetEventPublication create(TargetEventPublication item) {
            rows.put(item.getIdentifier(), item);
            return item;
        }
        @Override public void markCompleted(Object event, PublicationTargetIdentifier target, Instant when) {
            findIncompletePublicationsByEventAndTargetIdentifier(event, target)
                    .ifPresent(item -> markCompleted(item.getIdentifier(), when));
        }
        @Override public void markCompleted(UUID id, Instant when) {
            rows.get(id).markCompleted(when);
            resubmitting.remove(id);
        }
        @Override public boolean markResubmitted(UUID id, Instant when) {
            return !rows.get(id).isCompleted() && resubmitting.add(id);
        }
        @Override public void markFailed(UUID id) { resubmitting.remove(id); }
        @Override public List<TargetEventPublication> findIncompletePublications() {
            return rows.values().stream().filter(item -> !item.isCompleted()).toList();
        }
        @Override public List<TargetEventPublication> findIncompletePublicationsPublishedBefore(Instant when) {
            return findIncompletePublications().stream().filter(item -> item.getPublicationDate().isBefore(when)).toList();
        }
        @Override public Optional<TargetEventPublication> findIncompletePublicationsByEventAndTargetIdentifier(
                Object event, PublicationTargetIdentifier target) {
            return findIncompletePublications().stream().filter(item -> item.isAssociatedWith(event, target)).findFirst();
        }
        @Override public List<TargetEventPublication> findCompletedPublications() {
            return rows.values().stream().filter(TargetEventPublication::isCompleted).toList();
        }
        @Override public void deletePublications(List<UUID> ids) { ids.forEach(rows::remove); }
        @Override public void deleteCompletedPublications() { rows.values().removeIf(TargetEventPublication::isCompleted); }
        @Override public void deleteCompletedPublicationsBefore(Instant when) {
            rows.values().removeIf(item -> item.getCompletionDate().filter(time -> time.isBefore(when)).isPresent());
        }
    }
}
