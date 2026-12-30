package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.mailbox.service.MarketingMailRecipients;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.MockMultipartFile;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;

import static kr.it.reserve.mailbox.bulk.BulkMailTransport.Result.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class BulkMailTest {
    final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    final Clock clock = mock(Clock.class);
    final AtomicLong now = new AtomicLong(1_800_000_000_000L);
    final AdminMailService mail = mock(AdminMailService.class);
    final MemberRepository members = mock(MemberRepository.class);
    final ResourceRateLimiter limits = mock(ResourceRateLimiter.class);
    final RateLimiter rates = mock(RateLimiter.class);
    final UUID key = UUID.randomUUID();
    final AtomicInteger calls = new AtomicInteger();
    final java.util.Set<String> accepted = ConcurrentHashMap.newKeySet();
    BulkMailStore store;
    JdbcTemplate db;
    BulkMailService service;

    javax.sql.DataSource testDatabase() {
        return new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=10000", "sa", "");
    }

    @BeforeEach
    void init() {
        var source = testDatabase();
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/admin-mail-outbox.sql")).execute(source);
        db = new JdbcTemplate(source);
        store = new BulkMailStore(db, new DataSourceTransactionManager(source), json, new MarketingMailRecipients(db));
        when(clock.millis()).thenAnswer(call -> now.get());
        when(rates.tryConsume(anyString(), any())).thenReturn(true);
        when(mail.buildReplyHtml(anyString())).thenReturn("<p>안내</p>");
        when(mail.archiveBulkDelivery(anyString(), anyString(), anyString(), anyString(), anyString(), anyList())).thenReturn(13L);
        when(members.findByIdAndDeletedAtIsNull(7L)).thenReturn(Optional.of(Member.builder().role(Role.ADMIN).build()));
        service = service(false);
    }

    BulkMailService service(boolean local) {
        return new BulkMailService(store, mail, rates, "RESERVE <sender@example.test>", local, clock);
    }

    BulkMailRequest request(int count) {
        return new BulkMailRequest(IntStream.range(0, count).mapToObj(i -> "user" + i + "@example.test").toList(), "제목", "안내", false);
    }

    private BulkMailRequest marketing(int count) {
        db.execute("""
                CREATE TABLE member (member_id BIGINT PRIMARY KEY, email VARCHAR(255) UNIQUE, mail_address_version VARCHAR(36),
                    marketing_agreed BOOLEAN DEFAULT TRUE, terms_agreed BOOLEAN DEFAULT TRUE,
                    status VARCHAR(16) DEFAULT 'ACTIVE', suspended_until TIMESTAMP NULL,
                    deleted_at TIMESTAMP NULL, account_recovery_digest VARCHAR(64))
                """);
        // 동의·철회 시각이 같은 경우에도 순서를 구분해야 해요.
        db.execute("""
                CREATE TABLE marketing_consent_history (marketing_consent_history_id BIGINT PRIMARY KEY,
                    member_id BIGINT NOT NULL, agreed BOOLEAN NOT NULL,
                    created_at TIMESTAMP NOT NULL DEFAULT '2026-01-02 00:00:00')
                """);
        var data = request(count);
        for (int i = 0; i < count; i++) {
            db.update("INSERT INTO member (member_id, email, mail_address_version) VALUES (?, ?, ?)",
                    101 + i, data.recipients().get(i), java.util.UUID.randomUUID().toString());
            history(1001 + i, 101 + i, true);
        }
        return new BulkMailRequest(data.recipients(), data.subject(), data.body(), null);
    }

    private void history(int id, int member, boolean agreed) {
        db.update("INSERT INTO marketing_consent_history (marketing_consent_history_id,member_id,agreed) VALUES (?,?,?)",
                id, member, agreed);
    }

    private String job(int position) {
        return db.queryForObject("SELECT job_id FROM admin_mail_outbox WHERE ordinal_no = ?", String.class, position);
    }

    BulkMailWorker worker(BulkMailTransport transport) {
        return new BulkMailWorker(store, transport, mail, members, limits, clock, false);
    }

    BulkMailTransport.Response accept(BulkMailStore.Job job, String ignored) {
        calls.incrementAndGet();
        accepted.add(job.id());
        return new BulkMailTransport.Response(ACCEPTED, job.id());
    }

    BulkMailReceipt status(BulkMailReceipt receipt) {
        return service.status(7, UUID.fromString(receipt.batchId()));
    }

    @Test
    void concurrentSameRequestAndOverlappingWorkersDeliverEachRecipientOnce() throws Exception {
        var request = request(500);
        try (var pool = Executors.newFixedThreadPool(6)) {
            var start = new CountDownLatch(1);
            var submissions = IntStream.range(0, 6).mapToObj(i -> pool.submit(() -> {
                start.await();
                return service.submit(7, key, request, List.of());
            })).toList();
            start.countDown();
            var receipt = submissions.getFirst().get();
            for (var response : submissions) assertThat(response.get().batchId()).isEqualTo(receipt.batchId());
            var ids = store.due(now.get(), 600, false);
            assertThat(ids).hasSize(500);
            var worker = worker(this::accept);
            var results = ids.stream().flatMap(id -> IntStream.range(0, 2).mapToObj(i -> pool.submit(() -> worker.handle(id)))).toList();
            for (var result : results) result.get();
            assertThat(calls).hasValue(500);
            assertThat(accepted).hasSize(500);
            assertThat(status(receipt).sent()).isEqualTo(500);
            assertThat(status(receipt).pending()).isZero();
            assertThat(db.queryForObject("SELECT count(*) FROM admin_mail_batch WHERE payload IS NOT NULL", Integer.class)).isZero();
            assertThat(db.queryForObject("SELECT count(recipient) FROM admin_mail_outbox", Integer.class)).isZero();
            assertThat(service.submit(7, key, request, List.of()).sent()).isEqualTo(500);
        }
    }

    @Test
    void batchAndRecipientsRollBackTogether() {
        db.execute("ALTER TABLE admin_mail_outbox ADD CONSTRAINT reject_second CHECK (ordinal_no <> 2)");
        assertThatThrownBy(() -> service.submit(7, key, request(3), List.of())).isInstanceOf(org.springframework.dao.DataAccessException.class);
        assertThat(db.queryForObject("SELECT count(*) FROM admin_mail_batch", Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM admin_mail_outbox", Integer.class)).isZero();
    }

    @Test
    void responseLossUsesSameProviderKeyAndPayloadEvenAfterRestart() {
        var files = List.<org.springframework.web.multipart.MultipartFile>of(
                new MockMultipartFile("photos", "이용 안내.txt", "text/plain", "안내".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var receipt = service.submit(7, key, request(2), files);
        var bodies = new ConcurrentHashMap<String, byte[]>();
        BulkMailTransport provider = (job, id) -> {
            var response = accept(job, id);
            try {
                var body = BulkMailTransport.encode(job, id, json);
                var tree = json.readTree(body);
                assertThat(tree.path("to").size()).isOne();
                assertThat(tree.path("to").get(0).asText()).isEqualTo(job.recipient());
                assertThat(tree.path("attachments").get(0).path("filename").asText()).isEqualTo("이용 안내.txt");
                var previous = bodies.putIfAbsent(job.id(), body);
                if (previous == null) return new BulkMailTransport.Response(RETRY, null);
                assertThat(body).isEqualTo(previous);
            } catch (java.io.IOException e) { throw new AssertionError(e); }
            return response;
        };
        store.due(now.get(), 5, false).forEach(worker(provider)::handle);
        assertThat(status(receipt).pending()).isEqualTo(2);
        now.addAndGet(6000);
        store.due(now.get(), 5, false).forEach(worker(provider)::handle);
        assertThat(accepted).hasSize(2);
        assertThat(calls).hasValue(4);
        assertThat(status(receipt).sent()).isEqualTo(2);
        verify(mail, times(2)).archiveBulkDelivery(anyString(), anyString(), anyString(), anyString(), anyString(), anyList());
    }

    @Test
    void archiveFailureIsRecoveredWithoutContactingTransportAgain() {
        when(mail.archiveBulkDelivery(anyString(), anyString(), anyString(), anyString(), anyString(), anyList()))
                .thenThrow(new IllegalStateException("archive unavailable")).thenReturn(14L);
        var receipt = service.submit(7, key, request(2), List.of());
        var jobs = store.due(now.get(), 5, false);
        var worker = worker(this::accept);
        assertThatThrownBy(() -> worker.handle(jobs.getFirst())).isInstanceOf(IllegalStateException.class);
        worker.handle(jobs.getLast());
        now.addAndGet(BulkMailStore.LEASE_MS);
        store.due(now.get(), 5, false).forEach(worker(this::accept)::handle);
        assertThat(status(receipt).sent()).isEqualTo(2);
        assertThat(calls).hasValue(2);
    }

    @Test
    void lostRelayAndExpiredLeaseCannotResendAfterWindowOrCommitAnOldResult() {
        var receipt = service.submit(7, key, request(2), List.of());
        var ids = store.due(now.get(), 5, false);
        assertThat(store.reservePublish(ids.getFirst(), now.get())).isTrue();
        var stale = store.claim(ids.getLast(), now.get(), false).orElseThrow();
        assertThat(store.beforeTransport(stale, clock)).isTrue();
        now.addAndGet(BulkMailWorker.RETRY_WINDOW);
        store.due(now.get(), 5, false).forEach(worker(this::accept)::handle);
        assertThat(store.accepted(stale, "late")).isFalse();
        assertThat(status(receipt).review()).isOne();
        assertThat(status(receipt).sent()).isOne();
        assertThat(calls).hasValue(1);
        assertThat(status(receipt).issues().getFirst().reason()).isEqualTo("CHECK_PROVIDER");
        assertThat(store.due(now.get(), 5, false)).isEmpty();
        assertThat(db.queryForObject("SELECT count(*) FROM admin_mail_batch WHERE remaining <> 0 OR payload IS NOT NULL", Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM admin_mail_outbox WHERE recipient IS NOT NULL", Integer.class)).isZero();
        assertThat(service.submit(7, key, request(2), List.of()).review()).isOne();
    }

    @Test
    void singleMessageAlsoRequiresTheLatestConsentAndAnUnrestrictedAccount() {
        var recipients = new MarketingMailRecipients(db);
        var address = marketing(2).recipients().getFirst();
        assertThat(recipients.allows(address.toUpperCase(java.util.Locale.ROOT))).isTrue();
        history(3000, 101, false);
        assertThat(recipients.allows(address)).isFalse();
        history(3001, 101, true);
        assertThat(recipients.allows(address)).isTrue();
        db.update("UPDATE member SET account_recovery_digest = 'locked' WHERE member_id = 101");
        assertThat(recipients.allows(address)).isFalse();
        db.update("UPDATE member SET account_recovery_digest = NULL, terms_agreed = FALSE WHERE member_id = 101");
        assertThat(recipients.allows(address)).isFalse();
        db.update("UPDATE member SET terms_agreed = TRUE, status = 'BANNED' WHERE member_id = 101");
        assertThat(recipients.allows(address)).isFalse();
        db.update("UPDATE member SET status = 'ACTIVE' WHERE member_id = 101");
        db.update("DELETE FROM marketing_consent_history WHERE member_id = 101");
        assertThat(recipients.allows(address)).isFalse();
    }

    @Test
    void consentAndRoleAndRateAreCheckedAtDispatch() {
        var marketing = marketing(3);
        history(2000, 101, false);
        assertThatThrownBy(() -> service.submit(7, key, marketing, List.of())).isInstanceOf(BusinessException.class);
        history(2001, 101, true);
        var receipt = service.submit(7, key, marketing, List.of());
        var worker = worker(this::accept);
        db.update("UPDATE member SET marketing_agreed = FALSE WHERE member_id = 101");
        worker.handle(job(1));
        when(members.findByIdAndDeletedAtIsNull(7L)).thenReturn(Optional.empty());
        worker.handle(job(2));
        verifyNoInteractions(limits);
        when(members.findByIdAndDeletedAtIsNull(7L)).thenReturn(Optional.of(Member.builder().role(Role.ADMIN).build()));
        doThrow(ResourceLimitException.exceeded("메일", 60_000)).doNothing().when(limits).adminMail(7);
        worker.handle(job(3));
        assertThat(status(receipt).blocked()).isEqualTo(2);
        assertThat(calls).hasValue(0);
        assertThat(store.due(now.get(), 5, false)).isEmpty();
        now.addAndGet(60_000);
        store.due(now.get(), 5, false).forEach(worker::handle);
        assertThat(status(receipt).sent()).isOne();
        assertThat(calls).hasValue(1);
    }

    @Test
    void queuedMarketingDoesNotFollowAnUnverifiedOrReverifiedAddress() {
        var request = marketing(3);
        var receipt = service.submit(7, key, request, List.of());
        db.update("UPDATE member SET mail_address_version = NULL WHERE member_id = 101");
        db.update("UPDATE member SET mail_address_version = ? WHERE member_id = 102", java.util.UUID.randomUUID().toString());
        store.due(now.get(), 10, false).forEach(worker(this::accept)::handle);
        assertThat(accepted).containsExactly(job(3));
        assertThat(status(receipt).blocked()).isEqualTo(2);
    }

    @Test
    void originalMemberAndConsentMustStillMatchEvenWhenTimestampsAndAddressesMatch() {
        var request = marketing(9);
        var receipt = service.submit(7, key, request, List.of());
        history(2001, 101, false);
        history(2002, 101, true);
        db.update("UPDATE member SET deleted_at = CURRENT_TIMESTAMP, email = 'former@example.invalid' WHERE member_id = 102");
        db.update("INSERT INTO member (member_id, email, mail_address_version) VALUES (202, ?, ?)",
                request.recipients().get(1), java.util.UUID.randomUUID().toString());
        history(2003, 202, true);
        db.update("UPDATE member SET email = 'changed@example.test' WHERE member_id = 103");
        db.update("UPDATE member SET deleted_at = CURRENT_TIMESTAMP WHERE member_id = 104");
        db.update("UPDATE member SET status = 'SUSPENDED' WHERE member_id = 105");
        db.update("UPDATE member SET status = 'BANNED' WHERE member_id = 106");
        db.update("UPDATE member SET account_recovery_digest = 'pending' WHERE member_id = 107");
        db.update("UPDATE member SET status = 'SUSPENDED', suspended_until = '2025-01-01 00:00:00' WHERE member_id = 108");
        assertThat(service.submit(7, key, request, List.of()).batchId()).isEqualTo(receipt.batchId());
        store.due(now.get(), 10, false).forEach(worker(this::accept)::handle);
        assertThat(accepted).containsExactlyInAnyOrder(job(8), job(9));
        assertThat(status(receipt).blocked()).isEqualTo(7);
        assertThat(status(receipt).issues()).extracting(BulkMailReceipt.Issue::reason).containsOnly("CONSENT_REVOKED");
        verify(limits, times(2)).adminMail(7);
        assertThat(db.queryForObject("SELECT count(payload) FROM admin_mail_batch", Integer.class)).isZero();
    }

    @Test
    void consentChangesDuringQuotaCheckOrBeforeRetryPreventAnotherTransmission() {
        var receipt = service.submit(7, key, marketing(2), List.of());
        doAnswer(call -> { history(2000, 101, false); return null; }).doNothing().when(limits).adminMail(7);
        var worker = worker((job, id) -> {
            calls.incrementAndGet();
            return new BulkMailTransport.Response(RETRY, null);
        });
        worker.handle(job(1));
        assertThat(status(receipt).blocked()).isOne();
        assertThat(calls).hasValue(0);
        worker.handle(job(2));
        history(2001, 102, false);
        history(2002, 102, true);
        now.addAndGet(6000);
        worker.handle(job(2));
        assertThat(calls).hasValue(1);
        assertThat(status(receipt).review()).isOne();
        assertThat(status(receipt).issues().getLast().reason()).isEqualTo("CHECK_PROVIDER");
    }

    // 시도 트랜잭션이 끝나고 전송 직전으로 돌아오는 사이에 다른 요청이 확정되는 경우예요.
    private void afterAttemptCommit(Runnable change) {
        store = spy(store);
        doAnswer(call -> {
            assertThat((boolean) call.callRealMethod()).isTrue();
            change.run();
            return true;
        }).doCallRealMethod().when(store).beforeTransport(any(BulkMailStore.Job.class), any(Clock.class));
    }

    private enum HandoffChange { WITHDRAWN, RENEWED, REASSIGNED, ADDRESS, UNVERIFIED, VERIFIED_AGAIN, SUSPENDED, OUTBOX, ADMIN }

    @ParameterizedTest
    @EnumSource(HandoffChange.class)
    void anUnsentAdvertisementIsBlockedIfAuthorizationChangesAfterCommit(HandoffChange change) {
        var request = marketing(2);
        var receipt = service.submit(7, key, request, List.of());
        afterAttemptCommit(() -> {
            switch (change) {
                case WITHDRAWN -> history(2000, 101, false);
                case RENEWED -> {
                    history(2000, 101, false);
                    history(2001, 101, true);
                }
                case REASSIGNED -> {
                    db.update("UPDATE member SET email = 'former@example.invalid', deleted_at = CURRENT_TIMESTAMP WHERE member_id = 101");
                    db.update("INSERT INTO member (member_id, email, mail_address_version) VALUES (201, ?, ?)",
                            request.recipients().getFirst(), UUID.randomUUID().toString());
                    history(2000, 201, true);
                }
                case ADDRESS -> db.update("UPDATE member SET email = 'changed@example.test' WHERE member_id = 101");
                case UNVERIFIED -> db.update("UPDATE member SET mail_address_version = NULL WHERE member_id = 101");
                case VERIFIED_AGAIN -> db.update("UPDATE member SET mail_address_version = ? WHERE member_id = 101",
                        UUID.randomUUID().toString());
                case SUSPENDED -> db.update("UPDATE member SET status = 'SUSPENDED' WHERE member_id = 101");
                case OUTBOX -> db.update("UPDATE admin_mail_outbox SET recipient = 'changed@example.test' WHERE ordinal_no = 1");
                case ADMIN -> when(members.findByIdAndDeletedAtIsNull(7L)).thenReturn(Optional.empty());
            }
        });
        worker(this::accept).handle(job(1));
        assertThat(calls).hasValue(0);
        assertThat(status(receipt).issues()).containsExactly(new BulkMailReceipt.Issue(1, "BLOCKED",
                change == HandoffChange.ADMIN ? "ADMIN_REVOKED" : "CONSENT_REVOKED"));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void interruptedRetriesRequireReviewWhenConsentOrTheRetryWindowExpiresAfterCommit(boolean expired) {
        var receipt = service.submit(7, key, marketing(2), List.of());
        worker((job, messageId) -> {
            calls.incrementAndGet();
            return new BulkMailTransport.Response(RETRY, null);
        }).handle(job(1));
        now.addAndGet(expired ? BulkMailWorker.RETRY_WINDOW - 1 : 6000);
        afterAttemptCommit(() -> {
            if (expired) now.incrementAndGet();
            else history(2000, 101, false);
        });
        worker(this::accept).handle(job(1));
        assertThat(calls).hasValue(1);
        assertThat(status(receipt).issues()).containsExactly(new BulkMailReceipt.Issue(1, "REVIEW", "CHECK_PROVIDER"));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aPausedAdvertisingWorkerCannotUseAnExpiredOrReplacedLease(boolean reclaimed) {
        var receipt = service.submit(7, key, marketing(2), List.of());
        String id = job(1);
        afterAttemptCommit(() -> {
            now.addAndGet(BulkMailStore.LEASE_MS);
            if (reclaimed) assertThat(store.claim(id, now.get(), false)).isPresent();
        });
        var worker = worker(this::accept);
        worker.handle(id);
        assertThat(calls).hasValue(0);
        assertThat(status(receipt).issues()).isEmpty();
        if (reclaimed) now.addAndGet(BulkMailStore.LEASE_MS);
        worker.handle(id);
        assertThat(calls).hasValue(1);
        assertThat(status(receipt).sent()).isOne();
    }

    private BulkMailReceipt pendingRetriedAndAcceptedMarketing() {
        var receipt = service(false).submit(7, key, marketing(3), List.of());
        var retry = store.claim(job(2), now.get(), false).orElseThrow();
        assertThat(store.beforeTransport(retry, clock)).isTrue();
        store.retryTransport(retry, now.get());
        var acceptedJob = store.claim(job(3), now.get(), false).orElseThrow();
        assertThat(store.beforeTransport(acceptedJob, clock)).isTrue();
        assertThat(store.accepted(acceptedJob, "provider-confirmed")).isTrue();
        return receipt;
    }

    private void onlyRecoverAcceptedMail(BulkMailReceipt receipt) {
        now.addAndGet(BulkMailStore.LEASE_MS);
        store.due(now.get(), 5, false).forEach(worker(this::accept)::handle);
        var result = status(receipt);
        assertThat(result.sent()).isOne();
        assertThat(result.issues()).containsExactly(
                new BulkMailReceipt.Issue(1, "BLOCKED", "CONSENT_REVOKED"),
                new BulkMailReceipt.Issue(2, "REVIEW", "CHECK_PROVIDER"));
        assertThat(calls).hasValue(0);
        verifyNoInteractions(limits);
        verify(mail).archiveBulkDelivery(eq("user2@example.test"), anyString(), anyString(), anyString(), anyString(), anyList());
    }

    @Test
    void disablingEvidenceCannotDowngradePendingMarketingOrResendAcceptedMail() {
        var basic = store;
        var policy = spy(new MarketingMailRecipients(db));
        // 같은 회원과 동의 회차를 유지하고 작업 접수에 필요한 증빙 수준만 바꿔요.
        when(policy.requiresEvidence()).thenReturn(true);
        store = new BulkMailStore(db, new DataSourceTransactionManager(db.getDataSource()), json, policy);
        var receipt = pendingRetriedAndAcceptedMarketing();
        store = basic;
        onlyRecoverAcceptedMail(receipt);
    }

    @Test
    void anOldMarketingPayloadCannotAuthorizeANewSendOrPreventArchiveRecovery() throws Exception {
        var receipt = pendingRetriedAndAcceptedMarketing();
        var legacy = new BulkMailPayload("RESERVE <sender@example.test>", "제목", "안내", "<p>안내</p>", true, List.of());
        assertThat(json.valueToTree(legacy).has("consentProofs")).isFalse();
        db.update("UPDATE admin_mail_batch SET payload = ?", json.writeValueAsBytes(legacy));
        onlyRecoverAcceptedMail(receipt);
    }

    @Test
    void consentProofsStayInsideThePendingBatch() throws Exception {
        var receipt = service.submit(7, key, marketing(2), List.of());
        var claimed = store.claim(job(1), now.get(), false).orElseThrow();
        var proofs = claimed.payload().consentProofs();
        assertThat(proofs).hasSize(2);
        String body = json.readTree(BulkMailTransport.encode(claimed, "test", json)).toString();
        String api = json.writeValueAsString(status(receipt));
        for (String value : List.of(body, api, claimed.toString())) {
            assertThat(value).doesNotContain("consentProofs").doesNotContain(proofs.toArray(String[]::new));
        }
        assertThat(body).doesNotContain("user1@example.test");
        assertThat(api).doesNotContain("@example.test");
    }

    @Test
    void quotaDefersUnstartedSiblingsButNotAnAcceptedDelivery() {
        var receipt = service.submit(7, key, request(20), List.of());
        var ids = store.due(now.get(), 20, false);
        var acceptedJob = store.claim(ids.getFirst(), now.get(), false).orElseThrow();
        assertThat(store.beforeTransport(acceptedJob, clock)).isTrue();
        assertThat(store.accepted(acceptedJob, "provider-id")).isTrue();
        doThrow(ResourceLimitException.exceeded("메일", 600_000)).doNothing().when(limits).adminMail(7);
        var worker = worker(this::accept);
        ids.forEach(worker::handle);
        verify(limits, times(1)).adminMail(7);
        assertThat(status(receipt).pending()).isEqualTo(20);
        now.addAndGet(BulkMailStore.LEASE_MS);
        assertThat(store.due(now.get(), 20, false)).containsExactly(acceptedJob.id());
        worker.handle(acceptedJob.id());
        assertThat(status(receipt).sent()).isOne();
        assertThat(calls).hasValue(0);
        now.addAndGet(600_000 - BulkMailStore.LEASE_MS);
        store.due(now.get(), 20, false).forEach(worker::handle);
        assertThat(calls).hasValue(19);
        assertThat(accepted).hasSize(19);
        assertThat(status(receipt).sent()).isEqualTo(20);
    }

    @Test
    void checksOwnerPayloadAndLocalBoundary() {
        var receipt = service(true).submit(7, key, request(2), List.of());
        assertThatThrownBy(() -> service.status(8, UUID.fromString(receipt.batchId()))).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service(true).submit(7, key, request(3), List.of())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.submit(7, key, request(2), List.of())).isInstanceOf(BusinessException.class);
        assertThat(store.due(now.get(), 5, false)).isEmpty();
        String id = store.due(now.get(), 5, true).getFirst();
        worker(this::accept).handle(id);
        assertThat(calls).hasValue(0);
        for (var addresses : List.of(List.of("one@example.test", "external@example.com"),
                List.of("one@example.test", "ONE@example.test"))) {
            var invalid = new BulkMailRequest(addresses, "제목", "안내", false);
            assertThatThrownBy(() -> service(true).submit(7, UUID.randomUUID(), invalid, List.of())).isInstanceOf(BusinessException.class);
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_TEST_MAIL_REDIS", matches = "1")
    void redisRedeliveryAndLostStreamRecoverFromDatabase() throws Exception {
        var port = Integer.parseInt(System.getenv().getOrDefault("RESERVE_TEST_STREAMS_PORT", "6379"));
        var config = new RedisStandaloneConfiguration("127.0.0.1", port);
        config.setPassword(System.getenv("RESERVE_TEST_MAIL_PASSWORD"));
        var factory = new LettuceConnectionFactory(config);
        factory.afterPropertiesSet();
        String streamKey = "reserve:local:mail:test:" + UUID.randomUUID();
        var redis = new StringRedisTemplate(factory);
        try {
            var row = service.submit(7, key, request(64), List.of());
            var stream = new BulkMailStream(redis, streamKey, store, worker(this::accept), false, clock);
            StreamOperations<String, String, String> ops = redis.opsForStream();
            stream.publish();
            redis.expire(streamKey, Duration.ofMinutes(3));
            ops.createGroup(streamKey, ReadOffset.from("0-0"), "delivery");
            var first = ops.read(Consumer.from("delivery", "stopped"), StreamReadOptions.empty().count(1),
                    StreamOffset.create(streamKey, ReadOffset.lastConsumed())).getFirst();
            assertThat(first.getValue()).containsOnlyKeys("job");
            String id = first.getValue().get("job");
            worker(this::accept).handle(id);
            ops.add(streamKey, first.getValue());
            assertThat(ops.pending(streamKey, "delivery").getTotalPendingMessages()).isOne();
            stream.drain();
            assertThat(calls).hasValue(16);
            // 이미 수락한 작업의 ACK 누락과 아직 읽지 않은 작업의 스트림 소실을 함께 재현해요.
            stream.publish();
            redis.delete(streamKey);
            now.addAndGet(BulkMailStore.LEASE_MS + 1);
            var restarted = new BulkMailStream(redis, streamKey, store, worker(this::accept), false, clock);
            for (int pass = 0; pass < 5; pass++) {
                restarted.publish();
                restarted.drain();
            }
            assertThat(status(row).sent()).isEqualTo(64);
            assertThat(accepted).hasSize(64);
            assertThat(calls).hasValue(64);
            assertThat(ops.pending(streamKey, "delivery").getTotalPendingMessages()).isZero();
            assertThat(ops.size(streamKey)).isZero();
        } finally {
            try { redis.delete(streamKey); } finally { factory.destroy(); }
        }
    }

    @Test
    void responseClassificationOnlyAcceptsConfirmedIds() throws Exception {
        assertThat(BulkMailTransport.parse(200, "{\"id\":\"accepted-id\"}", json).result()).isEqualTo(ACCEPTED);
        assertThat(BulkMailTransport.parse(200, "{}", json).result()).isEqualTo(RETRY);
        assertThat(BulkMailTransport.parse(409, "{\"name\":\"concurrent_idempotent_requests\"}", json).result()).isEqualTo(RETRY);
        assertThat(BulkMailTransport.parse(409, "{}", json).result()).isEqualTo(REVIEW);
        assertThat(BulkMailTransport.parse(429, "", json).result()).isEqualTo(RETRY);
        assertThat(BulkMailTransport.parse(503, "", json).result()).isEqualTo(RETRY);
        assertThat(BulkMailTransport.parse(422, "", json).result()).isEqualTo(REJECTED);
    }
}
