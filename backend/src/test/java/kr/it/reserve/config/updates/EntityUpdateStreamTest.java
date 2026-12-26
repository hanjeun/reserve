package kr.it.reserve.config.updates;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.config.JwtSessionFixture;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.Optional;
import java.time.LocalDateTime;
import java.util.concurrent.RejectedExecutionException;

import static kr.it.reserve.config.updates.EntityUpdates.Domain.*;
import static kr.it.reserve.config.updates.EntityUpdates.Operation.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class EntityUpdateStreamTest {
    private final UpdateStreamAccess access = mock(UpdateStreamAccess.class);
    private final List<SseEmitter> emitted = new ArrayList<>();
    private final EntityUpdateStream stream = new EntityUpdateStream(access, () -> {
        SseEmitter emitter = mock(SseEmitter.class);
        emitted.add(emitter);
        return emitter;
    });

    @Test
    void everyConnectionStartsWithReconciliationMetadataAndUtcServerTime() throws Exception {
        stream.subscribePublic("127.0.0.1");
        var sent = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(emitted.getFirst()).send(sent.capture());
        var ready = sent.getValue().build().stream().map(item -> item.getData())
                .filter(java.util.Map.class::isInstance).map(java.util.Map.class::cast).findFirst().orElseThrow();
        assertThat(ready.get("epoch")).isInstanceOf(String.class);
        assertThat(ready.get("revision")).isEqualTo(0L);
        assertThat(ready.get("revisionTracksGaps")).isEqualTo(true);
        assertThat((EntityUpdates.Domain[]) ready.get("domains")).contains(FEED, NEWS, WAITING, RESERVATION).doesNotContain(SESSION);
        assertThatCode(() -> java.time.Instant.parse((String) ready.get("serverTime"))).doesNotThrowAnyException();
    }

    @Test
    void announcementsOnlyInvalidateTheCollectionForCurrentSessions() throws Exception {
        var current = member(1, Role.USER);
        when(access.current(any())).thenReturn(true);
        stream.subscribePublic("127.0.0.1");
        stream.subscribe(current, null, null, "current");
        stream.subscribe(member(2, Role.USER), null, null, "expired");
        emitted.forEach(org.mockito.Mockito::clearInvocations);
        when(access.currentForHeartbeat(any())).thenReturn(Set.of(UpdateStreamAccess.identity(current, null, null, "current")));

        stream.changed(new EntityUpdates.Change(SYSTEM_ANNOUNCEMENT, 0L, null, null, INVALIDATED, null, false, Set.of(), false));

        verify(access).currentForHeartbeat(any());
        verify(emitted.get(1)).send(any(SseEmitter.SseEventBuilder.class));
        verifyNoInteractions(emitted.get(0), emitted.get(2));
        var updates = new EntityUpdates(event -> fail("Must reject the invalid signal before publishing"));
        assertThatIllegalArgumentException().isThrownBy(
                () -> updates.publish(SYSTEM_ANNOUNCEMENT, 42L, null, null, UPDATED, false, Set.of(), false));
        assertThatIllegalArgumentException().isThrownBy(
                () -> updates.publish(SYSTEM_ANNOUNCEMENT, 0L, null, null, INVALIDATED, true, Set.of(), false));
    }

    @Test
    void privateChangesReachOnlyTheirRecipientsAndNeverAnonymousOrOtherAccounts() throws Exception {
        when(access.current(any())).thenReturn(true);
        stream.subscribePublic("127.0.0.1");
        stream.subscribe(member(1, Role.USER));
        stream.subscribe(member(2, Role.USER));
        stream.subscribe(member(3, Role.ADMIN));
        emitted.forEach(org.mockito.Mockito::clearInvocations);
        clearInvocations(access);

        stream.changed(change(NOTIFICATION, false, Set.of(1L), false));

        verify(emitted.get(1)).send(any(SseEmitter.SseEventBuilder.class));
        for (int index : new int[]{0, 2, 3}) verify(emitted.get(index), never()).send(any(SseEmitter.SseEventBuilder.class));
        verify(access).current(argThat(identity -> identity.memberId().equals(1L)));
        verifyNoMoreInteractions(access);
    }

    @Test
    void authorizedReservationAdministratorsReceiveSignalsWithoutLeakingThemToOtherUsers() throws Exception {
        when(access.current(any())).thenReturn(true);
        stream.subscribe(member(1, Role.USER));
        stream.subscribe(member(2, Role.USER));
        stream.subscribe(member(3, Role.ADMIN));
        emitted.forEach(org.mockito.Mockito::clearInvocations);

        stream.changed(change(RESERVATION, false, Set.of(1L), true));

        verify(emitted.get(0)).send(any(SseEmitter.SseEventBuilder.class));
        verify(emitted.get(1), never()).send(any(SseEmitter.SseEventBuilder.class));
        verify(emitted.get(2)).send(any(SseEmitter.SseEventBuilder.class));
    }

    @Test
    void publicPayloadContainsOnlyMetadataAndAnOrderedEpochScopedId() throws Exception {
        stream.subscribePublic("127.0.0.1");
        SseEmitter emitter = emitted.getFirst();
        clearInvocations(emitter);
        stream.changed(change(FEED, true, Set.of(91L), false));
        stream.changed(change(COMMENT, true, Set.of(92L), false));

        var sent = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(emitter, times(2)).send(sent.capture());
        List<EntityUpdateStream.Signal> signals = sent.getAllValues().stream()
                .flatMap(event -> event.build().stream()).map(item -> item.getData())
                .filter(EntityUpdateStream.Signal.class::isInstance).map(EntityUpdateStream.Signal.class::cast).toList();
        assertThat(signals).hasSize(2);
        assertThat(signals.get(1).epoch()).isEqualTo(signals.getFirst().epoch());
        assertThat(signals.get(1).revision()).isEqualTo(signals.getFirst().revision() + 1);
        assertThat(signals.getFirst().eventId()).isEqualTo(signals.getFirst().epoch() + ":" + signals.getFirst().revision());
        var json = new ObjectMapper().readTree(new ObjectMapper().writeValueAsString(signals.getFirst()));
        assertThat(json.properties().stream().map(java.util.Map.Entry::getKey).toList())
                .containsExactlyInAnyOrder("eventId", "epoch", "revision", "domain", "entityId", "parentId", "storeId", "operation");
        assertThat(json.toString()).doesNotContain("\"memberId\"", "\"recipient\"", "\"content\"", "\"email\"", "\"token\"", "\"qr\"");
    }

    @Test
    void draftIdentifierNeverReachesPublicStreamAndPrivateDomainsRemainPrivateEvenWithABadFlag() throws Exception {
        when(access.current(any())).thenReturn(true);
        stream.subscribePublic("127.0.0.1");
        stream.subscribe(member(1, Role.USER));
        emitted.forEach(org.mockito.Mockito::clearInvocations);
        stream.changed(change(FEED, false, Set.of(1L), false));
        stream.changed(change(LIKE, true, Set.of(1L), false));
        verify(emitted.getFirst(), never()).send(any(SseEmitter.SseEventBuilder.class));
        verify(emitted.get(1), times(2)).send(any(SseEmitter.SseEventBuilder.class));
    }

    @Test
    void confirmedAccountChangeEndsTheStreamBeforeAnyFurtherUpdate() throws Exception {
        when(access.current(any())).thenReturn(true);
        stream.subscribe(member(1, Role.USER));
        SseEmitter emitter = emitted.getFirst();
        clearInvocations(emitter);
        when(access.current(any())).thenReturn(false);
        stream.changed(change(FEED, true, Set.of(), false));
        stream.heartbeat();
        var sent = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(emitter).send(sent.capture());
        assertThat(sent.getValue().build().toString()).doesNotContain("Signal");
        assertThat(sent.getValue().build().stream().map(item -> item.getData()).toList().toString()).contains("session-ended");
        verify(emitter).complete();
    }

    @Test
    void transientDatabaseFailureDisconnectsWithoutClaimingThatTheSessionExpired() throws Exception {
        when(access.current(any())).thenReturn(true);
        stream.subscribe(member(1, Role.USER));
        SseEmitter emitter = emitted.getFirst();
        clearInvocations(emitter);
        stream.subscribePublic("public");
        var publicConnection = emitted.get(1);
        clearInvocations(publicConnection);
        when(access.currentForHeartbeat(any())).thenThrow(new IllegalStateException("temporary database failure"));
        stream.heartbeat();
        verify(emitter, never()).send(any(SseEmitter.SseEventBuilder.class));
        verify(emitter).complete();
        verify(publicConnection).send(any(SseEmitter.SseEventBuilder.class));
        verify(publicConnection, never()).complete();
    }

    @Test
    void delayedOAuthRevocationDisconnectsOnlyTheOriginalFamilyBeforePrivateDelivery() throws Exception {
        MemberRepository members = mock(MemberRepository.class);
        Member member = member(1, Role.USER);
        UpdateStreamAccess liveAccess = new UpdateStreamAccess(members, JwtSessionFixture.activeStreamDevices(member));
        member.setProvider(AuthProvider.GOOGLE);
        LocalDateTime oldAuthentication = LocalDateTime.of(2026, 10, 16, 8, 0);
        LocalDateTime cutoff = oldAuthentication.plusMinutes(1);
        LocalDateTime newAuthentication = cutoff.plusNanos(500_000_000);
        member.setOauthAuthenticatedAt(newAuthentication);
        when(members.findByIdAndDeletedAtIsNull(1L)).thenReturn(Optional.of(member));
        SseEmitter oldConnection = mock(SseEmitter.class);
        SseEmitter newConnection = mock(SseEmitter.class);
        SseEmitter publicConnection = mock(SseEmitter.class);
        var emitters = List.of(oldConnection, newConnection, publicConnection).iterator();
        EntityUpdateStream liveStream = new EntityUpdateStream(liveAccess, emitters::next);
        liveStream.subscribe(member, oldAuthentication, "OAUTH", "old-device");
        liveStream.subscribe(member, newAuthentication, "OAUTH", "new-device");
        liveStream.subscribePublic("127.0.0.1");
        clearInvocations(oldConnection, newConnection, publicConnection);

        member.recordOAuthSecurityRevocation(cutoff);
        liveStream.changed(change(NOTIFICATION, false, Set.of(1L), false));

        var oldSignal = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(oldConnection).send(oldSignal.capture());
        assertThat(oldSignal.getValue().build().stream().map(SseEmitter.DataWithMediaType::getData).toList().toString())
                .contains("session-ended").doesNotContain("Signal");
        verify(oldConnection).complete();
        verify(newConnection).send(any(SseEmitter.SseEventBuilder.class));
        verify(newConnection, never()).complete();
        verifyNoInteractions(publicConnection);
        clearInvocations(oldConnection, newConnection, publicConnection);
        liveStream.heartbeat();
        verifyNoInteractions(oldConnection);
        verify(newConnection).send(any(SseEmitter.SseEventBuilder.class));
        verify(publicConnection).send(any(SseEmitter.SseEventBuilder.class));
    }

    @Test
    void aPasswordConnectionAfterAnOAuthCutoffReceivesPrivateUpdatesUntilItsVersionIsRevoked() throws Exception {
        MemberRepository members = mock(MemberRepository.class);
        Member member = member(1, Role.USER);
        UpdateStreamAccess liveAccess = new UpdateStreamAccess(members, JwtSessionFixture.activeStreamDevices(member));
        member.setProvider(AuthProvider.GOOGLE);
        member.setPassword("enabled-password-hash");
        member.recordOAuthSecurityRevocation(LocalDateTime.of(2026, 10, 16, 8, 0));
        when(members.findByIdAndDeletedAtIsNull(1L)).thenReturn(Optional.of(member));
        SseEmitter connection = mock(SseEmitter.class);
        EntityUpdateStream liveStream = new EntityUpdateStream(liveAccess, () -> connection);
        liveStream.subscribe(member, null, "PASSWORD", "password-device");
        clearInvocations(connection);

        liveStream.changed(change(NOTIFICATION, false, Set.of(1L), false));
        verify(connection).send(any(SseEmitter.SseEventBuilder.class));
        verify(connection, never()).complete();
        clearInvocations(connection);

        member.rotateAuthVersion();
        liveStream.heartbeat();
        var signal = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(connection).send(signal.capture());
        assertThat(signal.getValue().build().stream().map(SseEmitter.DataWithMediaType::getData).toList().toString())
                .contains("session-ended").doesNotContain("heartbeat");
        verify(connection).complete();
    }

    @Test
    void heartbeatReleasesDisconnectedSessionsButKeepsTheActiveConnectionLimit() throws Exception {
        var member = member(11, Role.USER);
        when(access.current(any())).thenReturn(true);
        var identity = UpdateStreamAccess.identity(member, null, null, "active");
        when(access.currentForHeartbeat(any())).thenReturn(Set.of(identity));
        for (int i = 0; i < EntityUpdateStream.MAX_PER_SCOPE; i++) stream.subscribe(member, null, null, "active");
        assertThatThrownBy(() -> stream.subscribe(member, null, null, "active")).isInstanceOf(MemberException.class);
        doThrow(new java.io.IOException("closed")).when(emitted.getFirst()).send(any(SseEmitter.SseEventBuilder.class));
        stream.heartbeat();
        assertThatCode(() -> stream.subscribe(member, null, null, "active")).doesNotThrowAnyException();
        assertThatThrownBy(() -> stream.subscribe(member, null, null, "active")).isInstanceOf(MemberException.class);
    }

    @Test
    void pendingSignupCannotSubscribeAndPerAccountAndAddressLimitsAreBounded() {
        when(access.current(any())).thenReturn(true);
        Member pending = member(1, Role.USER);
        pending.setTermsAgreed(false);
        assertThatThrownBy(() -> stream.subscribe(pending)).isInstanceOf(MemberException.class);
        for (int index = 0; index < EntityUpdateStream.MAX_PER_SCOPE; index++) stream.subscribe(member(2, Role.USER));
        assertThatThrownBy(() -> stream.subscribe(member(2, Role.USER))).isInstanceOf(MemberException.class);
        for (int index = 0; index < EntityUpdateStream.MAX_PER_SCOPE; index++) stream.subscribePublic("127.0.0.1");
        assertThatThrownBy(() -> stream.subscribePublic("127.0.0.1")).isInstanceOf(MemberException.class);
    }

    @Test
    void slowDeliveryQueueSaturationClosesConnectionsSoReadyCanReconcileWithoutLoggingUsersOut() throws Exception {
        SseEmitter emitter = mock(SseEmitter.class);
        EntityUpdateStream bounded = new EntityUpdateStream(access, () -> emitter,
                ignored -> { throw new RejectedExecutionException("full"); });
        bounded.subscribePublic("127.0.0.1");
        clearInvocations(emitter);
        assertThatCode(() -> bounded.changed(change(FEED, true, Set.of(), false))).doesNotThrowAnyException();
        verify(emitter).complete();
        verify(emitter, never()).send(any(SseEmitter.SseEventBuilder.class));
    }

    @Test
    void aRelayGapChangesTheRevisionEvenWhenNoEventWasDelivered() throws Exception {
        stream.subscribePublic("127.0.0.1");
        stream.relayReconnected(new RedisEntityUpdateRelay.Reconnected());
        stream.subscribePublic("127.0.0.1");

        verify(emitted.getFirst()).complete();
        var sent = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(emitted.get(1)).send(sent.capture());
        var ready = sent.getValue().build().stream().map(item -> item.getData())
                .filter(java.util.Map.class::isInstance).map(java.util.Map.class::cast).findFirst().orElseThrow();
        assertThat(ready.get("revision")).isEqualTo(1L);
    }

    private EntityUpdates.Change change(EntityUpdates.Domain domain, boolean visible, Set<Long> recipients, boolean admin) {
        return new EntityUpdates.Change(domain, 17L, 11L, 7L, UPDATED, null, visible, recipients, admin);
    }

    static Member member(long id, Role role) { return Member.builder().id(id).role(role).termsAgreed(true).build(); }

    @Test
    void logoutClosesOnlyTheCapturedDeviceAtTheNextDeliveryCheck() throws Exception {
        Member member = member(1, Role.USER);
        member.setProvider(AuthProvider.LOCAL);
        member.setPassword("synthetic-hash");
        var fixture = new kr.it.reserve.config.JwtSessionFixture(member);
        var first = fixture.issue(null);
        var second = fixture.issue(null);
        var guarded = new UpdateStreamAccess(fixture.members, fixture.tokens);
        SseEmitter one = mock(SseEmitter.class), two = mock(SseEmitter.class);
        var emitters = List.of(one, two).iterator();
        var live = new EntityUpdateStream(guarded, emitters::next);
        live.subscribe(member, null, "PASSWORD", fixture.tokens.getSessionId(first.accessToken()));
        live.subscribe(member, null, "PASSWORD", fixture.tokens.getSessionId(second.accessToken()));
        clearInvocations(one, two);
        fixture.service.revoke(first.refreshToken());
        live.heartbeat();
        var ended = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(one).send(ended.capture());
        assertThat(ended.getValue().build().stream().map(SseEmitter.DataWithMediaType::getData).toList().toString())
                .contains("session-ended").doesNotContain("heartbeat");
        verify(one).complete();
        verify(two).send(any(SseEmitter.SseEventBuilder.class));
        verify(two, never()).complete();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void sessionSignalsRecheckOnlyTheAddressedMemberAndDoNotEmitUpdates(boolean remote) throws Exception {
        Member member = member(1, Role.USER);
        var fixture = new kr.it.reserve.config.JwtSessionFixture(member);
        var first = fixture.issue(null);
        var second = fixture.issue(null);
        var guarded = new UpdateStreamAccess(fixture.members, fixture.tokens);
        SseEmitter one = mock(SseEmitter.class), two = mock(SseEmitter.class), publicStream = mock(SseEmitter.class);
        var emitters = List.of(one, two, publicStream).iterator();
        var live = new EntityUpdateStream(guarded, emitters::next);
        live.subscribe(member, null, "PASSWORD", fixture.tokens.getSessionId(first.accessToken()));
        live.subscribe(member, null, "PASSWORD", fixture.tokens.getSessionId(second.accessToken()));
        live.subscribePublic("127.0.0.1");
        clearInvocations(one, two, publicStream);
        fixture.service.revoke(first.refreshToken());
        verify(fixture.updates).recheckSessions(1L);
        var change = new EntityUpdates.Change(SESSION, 0L, null, null, INVALIDATED, null, false,
                remote ? Set.of() : Set.of(1L), false);
        if (remote) live.remoteChanged(new RedisEntityUpdateRelay.RemoteChanged(change, id -> id.equals(1L)));
        else live.changed(change);

        var ended = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
        verify(one).send(ended.capture());
        assertThat(ended.getValue().build().stream().map(SseEmitter.DataWithMediaType::getData).toList().toString())
                .contains("session-ended").doesNotContain("Signal");
        verify(one).complete();
        verifyNoInteractions(two, publicStream);
    }

}
