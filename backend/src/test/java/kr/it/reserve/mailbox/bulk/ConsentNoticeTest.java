package kr.it.reserve.mailbox.bulk;

import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.mailbox.service.MarketingMailRecipients;
import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.member.service.ConsentNoticeEligibility;
import kr.it.reserve.member.service.MarketingConsentRecorder;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;

import static kr.it.reserve.mailbox.bulk.BulkMailTransport.Result.ACCEPTED;
import static kr.it.reserve.mailbox.bulk.BulkMailTransport.Result.RETRY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ConsentNoticeTest {
    private static final String VERSION = java.util.UUID.randomUUID().toString();
    private static final String ADDRESS = "member@example.test";
    private static final String AGREED = "2024-02-28T15:01:00Z";
    private static final String OPENS = "2026-01-29T00:00:00Z";
    private static final String DEADLINE = "2026-02-27T15:00:00Z";
    private final ResourceRateLimiter limits = mock(ResourceRateLimiter.class);
    private final AdminMailService mail = mock(AdminMailService.class);
    private final ConcurrentLinkedQueue<BulkMailStore.Job> sent = new ConcurrentLinkedQueue<>();
    private final Clock clock = mock(Clock.class);
    private Instant now = Instant.parse(AGREED);
    private Connection connection;
    private JdbcTemplate db;
    private DataSourceTransactionManager tx;
    private ConsentNoticeStore store;
    private ConsentNoticeEligibility proof = new SyntheticEvidence(1, Age.FOURTEEN_OR_OLDER, true);

    private enum Age { UNKNOWN, UNDER_FOURTEEN, FOURTEEN_OR_OLDER }
    private record GuardianScope(long member, long history, String guardian) {}

    // 회신의 진위와 관계 심사 결과는 테스트에서만 주입해요. 회원가입 동의로 마케팅 동의를 대신하지 않아요.
    private final class SyntheticEvidence implements ConsentNoticeEligibility {
        final GuardianScope request;
        final Age age;
        final boolean marketingSelected;
        GuardianScope reply;
        GuardianScope relationship;
        boolean replyAuthenticated;
        boolean guardianAgreedToMarketing;
        boolean withdrawn;
        Instant validUntil = Instant.MAX;

        SyntheticEvidence(long history, Age age, boolean marketingSelected) {
            request = new GuardianScope(7, history, "guardian@example.test");
            this.age = age;
            this.marketingSelected = marketingSelected;
        }

        @Override
        public boolean allowed(long member, long history) {
            if (member != request.member() || history != request.history() || !marketingSelected
                    || withdrawn || !now.isBefore(validUntil)) return false;
            if (age == Age.FOURTEEN_OR_OLDER) return true;
            return age == Age.UNDER_FOURTEEN && replyAuthenticated && guardianAgreedToMarketing
                    && request.equals(reply) && request.equals(relationship);
        }
    }

    private SyntheticEvidence guardianApproval(long history) {
        return guardianApproval(history, true);
    }

    private SyntheticEvidence guardianApproval(long history, boolean marketingSelected) {
        var evidence = new SyntheticEvidence(history, Age.UNDER_FOURTEEN, marketingSelected);
        evidence.reply = evidence.request;
        evidence.replyAuthenticated = true;
        evidence.guardianAgreedToMarketing = true;
        evidence.relationship = evidence.request;
        return evidence;
    }

    DataSource testDatabase() throws SQLException {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;LOCK_TIMEOUT=10000", "sa", "");
        connection = source.getConnection();
        return source;
    }

    @BeforeEach
    void setup() throws SQLException {
        var source = testDatabase();
        db = new JdbcTemplate(source);
        tx = new DataSourceTransactionManager(source);
        db.execute("""
                CREATE TABLE member (member_id BIGINT PRIMARY KEY, email VARCHAR(254), marketing_agreed BOOLEAN,
                    terms_agreed BOOLEAN DEFAULT TRUE, status VARCHAR(16) DEFAULT 'ACTIVE', suspended_until TIMESTAMP,
                    deleted_at TIMESTAMP, account_recovery_digest VARCHAR(64))
                """);
        db.execute("""
                CREATE TABLE marketing_consent_history (marketing_consent_history_id BIGINT PRIMARY KEY,
                    member_id BIGINT NOT NULL, agreed BOOLEAN NOT NULL, created_at TIMESTAMP NOT NULL)
                """);
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/marketing-mail-address.sql"),
                new ClassPathResource("db/manual/marketing-consent-notice.sql")).execute(source);
        db.update("INSERT INTO member (member_id,email,marketing_agreed,mail_address_version) VALUES (7,?,TRUE,?)", ADDRESS, VERSION);
        when(clock.instant()).thenAnswer(call -> now);
        when(clock.getZone()).thenReturn(ZoneId.systemDefault());
        when(clock.millis()).thenAnswer(call -> now.toEpochMilli());
        when(clock.withZone(ConsentNoticeStore.SEOUL)).thenAnswer(call -> Clock.fixed(now, ConsentNoticeStore.SEOUL));
        when(mail.buildReplyHtml(anyString())).thenCallRealMethod();
        store = new ConsentNoticeStore(db, tx, clock, true, "a".repeat(32), () -> proof);
    }

    @AfterEach
    void close() throws SQLException {
        if (connection != null) connection.close();
    }

    private void record(long id, boolean agreed) {
        var user = Member.builder().id(7L).email(ADDRESS).marketingAgreed(agreed).build();
        ReflectionTestUtils.setField(user, "mailAddressVersion", VERSION);
        record(id, user);
    }

    private void record(long id, Member user) {
        boolean agreed = user.isMarketingAgreed();
        var history = MarketingConsentHistory.create(user, agreed, MarketingConsentHistory.Source.SETTINGS);
        LocalDateTime created = LocalDateTime.ofInstant(now, ZoneId.systemDefault());
        ReflectionTestUtils.setField(history, "id", id);
        ReflectionTestUtils.setField(history, "createdAt", created);
        new TransactionTemplate(tx).executeWithoutResult(status -> {
            db.update("UPDATE member SET marketing_agreed = ? WHERE member_id = 7", agreed);
            db.update("INSERT INTO marketing_consent_history VALUES (?,7,?,?)", id, agreed, created);
            store.record(history);
        });
    }

    private ConsentNoticeWorker worker(BulkMailTransport transport) {
        return new ConsentNoticeWorker(store, (job, messageId) -> {
            sent.add(job);
            return transport.send(job, messageId);
        }, limits, mail, "notify@example.test", true, clock);
    }

    private void runAt(String instant) {
        now = Instant.parse(instant);
        worker(BulkMailTransport.simulation()).tick();
    }

    private List<String> states() {
        return db.queryForList("SELECT state FROM marketing_consent_notice ORDER BY history_id,due_on", String.class);
    }

    private String reason() {
        return db.queryForObject("SELECT reason FROM marketing_consent_notice ORDER BY due_on LIMIT 1", String.class);
    }

    @Test
    void defaultOffCreatesNeitherRecorderNorDeliveryEvenWithOnlyDispatchFlag() {
        new ApplicationContextRunner().withUserConfiguration(ConsentNoticeConfiguration.class)
                .withPropertyValues("reserve.mail.consent-notice.dispatch-enabled=true")
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(MarketingConsentRecorder.class)
                        .doesNotHaveBean(ConsentNoticeConfiguration.Dispatch.class));
    }

    @Test
    void marketingNeedsAddressVerificationEvenWithoutNoticeScheduling() {
        db.update("INSERT INTO marketing_consent_history VALUES (1,7,TRUE,CURRENT_TIMESTAMP)");
        var context = new ApplicationContextRunner().withBean(JdbcTemplate.class, () -> db)
                .withBean(MarketingMailRecipients.class);
        context.run(app -> {
            var recipients = app.getBean(MarketingMailRecipients.class);
            assertThat(recipients.allows(ADDRESS)).isTrue();
            db.update("UPDATE member SET mail_address_version = NULL");
            assertThat(recipients.allows(ADDRESS)).isFalse();
            db.update("UPDATE member SET mail_address_version = 'invalid'");
            assertThat(recipients.allows(ADDRESS)).isFalse();
            db.update("UPDATE member SET mail_address_version = ?", VERSION);
        });
        context.withBean(ConsentNoticeStore.class, () -> store)
                .run(app -> assertThat(app.getBean(MarketingMailRecipients.class).allows(ADDRESS)).isFalse());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aChangedOriginalDayRequiresReviewInsteadOfAssumingWithdrawal(boolean historyChanged) {
        record(1, true);
        if (historyChanged) {
            db.update("UPDATE marketing_consent_history SET created_at = ? WHERE member_id = 7",
                    LocalDateTime.ofInstant(now.plus(Duration.ofDays(1)), ZoneId.systemDefault()));
        } else {
            // 윤일과 그 전날은 2년 뒤 기한이 같아도 서로 다른 원동의일이에요.
            db.update("UPDATE marketing_consent_notice SET consent_on = ? WHERE history_id = 1", LocalDate.of(2024, 2, 28));
        }
        var recipients = new MarketingMailRecipients(db, Optional.of(store));
        assertThat(recipients.allows(ADDRESS)).isFalse();
        runAt(OPENS);
        assertThat(states()).containsExactly("REVIEW");
        assertThat(reason()).isEqualTo("DATE_UNVERIFIED");
        assertThat(sent).isEmpty();
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Integer.class)).isZero();
    }

    @Test
    void marketingRechecksGuardianAndOriginalAddressForSingleAndBulkRecipients() {
        var guardian = guardianApproval(1);
        proof = guardian;
        record(1, true);
        String other = "other@example.test";
        db.update("INSERT INTO member (member_id,email,marketing_agreed) VALUES (8,?,TRUE)", other);
        db.update("INSERT INTO marketing_consent_history VALUES (2,8,TRUE,CURRENT_TIMESTAMP)");
        var source = new DelegatingDataSource(db.getDataSource()) {
            int reads;
            @Override public Connection getConnection() throws SQLException {
                reads++;
                return super.getConnection();
            }
        };
        var recipients = new MarketingMailRecipients(new JdbcTemplate(source), Optional.of(store));
        assertThat(recipients.requiresEvidence()).isTrue();
        var original = new MarketingMailRecipients.Consent(7, 1, VERSION);
        var batch = List.of(ADDRESS, other);
        assertThat(recipients.current(batch, clock.millis())).containsOnlyKeys(ADDRESS).containsEntry(ADDRESS, original);
        assertThat(source.reads).isOne();
        assertThat(recipients.stillAllows(ADDRESS, original)).isTrue();
        guardian.withdrawn = true;
        assertThat(recipients.stillAllows(ADDRESS, original)).isFalse();
        assertThat(recipients.current(batch, clock.millis())).isEmpty();
        proof = null;
        assertThat(recipients.allows(ADDRESS)).isFalse();
        proof = guardianApproval(1);
        String changed = "changed@example.test";
        db.update("UPDATE member SET email = ? WHERE member_id = 7", changed);
        assertThat(recipients.allows(changed)).isFalse();
        assertThat(recipients.current(List.of(ADDRESS, changed), clock.millis())).isEmpty();
    }

    @Test
    void legacyMixedCaseAddressIsMatchedByKeyButVerifiedAgainstTheOriginalSpelling() {
        String original = "Member@Example.test";
        var member = Member.builder().id(7L).email(original).marketingAgreed(true).build();
        ReflectionTestUtils.setField(member, "mailAddressVersion", VERSION);
        db.update("UPDATE member SET email = ? WHERE member_id = 7", original);
        record(1, member);
        var recipients = new MarketingMailRecipients(db, Optional.of(store));
        assertThat(recipients.current(List.of(original), clock.millis())).containsOnlyKeys(ADDRESS);
        db.update("UPDATE member SET email = ? WHERE member_id = 7", ADDRESS);
        assertThat(recipients.allows(ADDRESS)).isFalse();
    }

    private void changeAddress(String next, boolean verified) {
        var member = Member.builder().id(7L).email(next).marketingAgreed(true).build();
        if (verified) assertThat(member.confirmMailAddress(next)).isTrue();
        new TransactionTemplate(tx).executeWithoutResult(status -> {
            db.update("UPDATE member SET email = ?, mail_address_version = ? WHERE member_id = 7",
                    next, member.getMailAddressVersion());
            store.addressChanged(member);
        });
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void onlyVerifiedChangeCanMoveAnUnsentNoticeWithoutRestartingTheDeadline(boolean claimed) {
        record(1, true);
        now = Instant.parse(OPENS);
        String id = store.due(1).getFirst();
        var previous = claimed ? store.claim(id).orElseThrow() : null;
        var recipients = new MarketingMailRecipients(db, Optional.of(store));
        String latest = "latest@example.test";
        changeAddress(latest, false);
        assertThat(reason()).isEqualTo("ADDRESS_UNVERIFIED");
        assertThat(recipients.current(List.of(ADDRESS, latest), clock.millis())).isEmpty();
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).isEmpty();
        changeAddress(latest, true);
        assertThat(store.due(1)).hasSize(1).doesNotContain(id);
        if (claimed) assertThat(store.begin(previous, "superseded")).isNull();
        assertThat(recipients.current(List.of(ADDRESS, latest), clock.millis())).containsOnlyKeys(latest);
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(1);
        assertThat(sent.element().recipient()).isEqualTo(latest);
        assertThat(sent.element().payload().body()).contains("2024년 2월 29일");
        assertThat(db.queryForList("SELECT due_on FROM marketing_consent_notice ORDER BY due_on", java.sql.Date.class))
                .containsExactly(java.sql.Date.valueOf("2026-02-28"), java.sql.Date.valueOf("2028-02-29"));
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void firstVerifiedSocialMailboxCanOnlyResumeAnEligibleConsent(boolean eligible) {
        var member = Member.builder().id(7L).provider(AuthProvider.KAKAO).providerId("77")
                .email("kakao_77@kakao.local").marketingAgreed(true).build();
        db.update("UPDATE member SET email = ?, mail_address_version = NULL WHERE member_id = 7", member.getEmail());
        var original = proof;
        if (!eligible) proof = null;
        record(1, member);
        assertThat(reason()).isEqualTo(eligible ? "ADDRESS_UNVERIFIED" : "AGE_UNVERIFIED");
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isZero();
        runAt(OPENS);
        assertThat(sent).isEmpty();
        proof = original;
        changeAddress(ADDRESS, true);
        runAt(OPENS);
        if (eligible) {
            assertThat(sent).hasSize(1);
            assertThat(sent.element().recipient()).isEqualTo(ADDRESS);
            assertThat(sent.element().payload().body()).contains("2024년 2월 29일");
            assertThat(states()).containsExactly("SIMULATED", "WAITING");
        } else {
            assertThat(reason()).isEqualTo("AGE_UNVERIFIED");
            assertThat(sent).isEmpty();
        }
    }

    @Test
    void verifiedChangeAfterTransportStartsRequiresReviewAndPreservesLateReceipt() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> {
            changeAddress("other@example.test", true);
            return new BulkMailTransport.Response(ACCEPTED, "old-provider");
        }).tick();
        assertThat(reason()).isEqualTo("ADDRESS_CHANGED");
        assertThat(db.queryForObject("SELECT provider_id FROM marketing_consent_notice", String.class)).isEqualTo("old-provider");
        assertThat(states()).containsExactly("REVIEW");
        runAt(now.plusSeconds(300).toString());
        assertThat(sent).hasSize(1);
    }

    @Test
    void changingBackToTheSameAddressNeverResumesAnUncertainAttempt() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        changeAddress("other@example.test", true);
        changeAddress(ADDRESS, true);
        runAt(now.plusSeconds(300).toString());
        assertThat(sent).hasSize(1);
        assertThat(reason()).isEqualTo("ADDRESS_CHANGED");
    }

    @Test
    void newAddressCannotRestoreMissingGuardianEvidenceOrWithdrawnConsent() {
        record(1, true);
        proof = null;
        changeAddress("other@example.test", true);
        assertThat(reason()).isEqualTo("AGE_UNVERIFIED");
        changeAddress(ADDRESS, true);
        runAt(OPENS);
        assertThat(sent).isEmpty();
        record(2, false);
        changeAddress("other@example.test", true);
        assertThat(states()).containsExactly("REVIEW");
    }

    @Test
    void marketingOnlyUsesTheActiveNoticeInTheSameEnvironment() {
        record(1, true);
        var recipients = new MarketingMailRecipients(db, Optional.of(store));
        runAt(OPENS);
        assertThat(recipients.allows(ADDRESS)).isTrue();
        db.update("UPDATE marketing_consent_notice SET local_only = FALSE WHERE state = 'WAITING'");
        assertThat(recipients.allows(ADDRESS)).isFalse();
        db.update("UPDATE marketing_consent_notice SET local_only = TRUE, state = 'REVIEW' WHERE state = 'WAITING'");
        assertThat(recipients.allows(ADDRESS)).isFalse();
    }

    @Test
    void includesOnlyTheRequiredInformationAndUsesOriginalKoreanDayForTwoFourAndSixYears() {
        record(1, true);
        runAt("2026-01-28T23:59:59Z");
        assertThat(sent).isEmpty();
        runAt(OPENS);
        runAt(OPENS);
        assertThat(sent).hasSize(1);
        var payload = sent.element().payload();
        assertThat(payload.body()).contains("RESERVE", "2024년 2월 29일", "광고성 이메일 수신에 동의",
                "유지", "별도 조치", "철회", "마이페이지 → 내 정보 수정 → 설정", "이메일 마케팅 수신")
                .doesNotContain(ADDRESS, "추천", "결제", "쿠폰");
        assertThat(payload.html()).contains("2024년 2월 29일", "이메일 마케팅 수신",
                "width=device-width", "overflow-wrap:anywhere");
        assertThat(payload.marketing()).isFalse();
        runAt("2028-01-29T00:00:00Z");
        assertThat(sent).hasSize(1);
        runAt("2028-01-30T00:00:00Z");
        runAt("2030-01-29T00:00:00Z");
        assertThat(sent).hasSize(3);
        assertThat(states()).containsExactly("SIMULATED", "SIMULATED", "SIMULATED", "WAITING");
        assertThat(db.queryForList("SELECT due_on FROM marketing_consent_notice ORDER BY due_on", String.class))
                .containsExactly("2026-02-28", "2028-02-29", "2030-02-28", "2032-02-29");
        assertThat(store.missingEvidence()).isZero();
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isOne();
    }

    @Test
    void stopsAtMidnightInsteadOfSilentlySendingLate() {
        record(1, true);
        assertThat(store.alerts(LocalDate.of(2026, 2, 21)).atRisk()).isOne();
        runAt(DEADLINE);
        assertThat(states()).containsExactly("MISSED", "WAITING");
        assertThat(sent).isEmpty();
        assertThat(reason()).isEqualTo("DEADLINE");
        assertThat(store.alerts(LocalDate.of(2026, 2, 28))).isEqualTo(new ConsentNoticeStore.Alerts(0, 1, 0));
        assertThat(store.alerts(LocalDate.of(2026, 3, 2)).missed()).isZero();
    }

    @Test
    void oldMarketingFlagCannotInventConsentOrAnAddress() {
        assertThat(store.missingEvidence()).isOne();
        db.update("INSERT INTO marketing_consent_history VALUES (1,7,TRUE,CURRENT_TIMESTAMP)");
        runAt(OPENS);
        assertThat(store.missingEvidence()).isOne();
        assertThat(sent).isEmpty();
        assertThat(states()).isEmpty();
    }

    @Test
    void unverifiedConsentDoesNotCollectAddressAndIsNotRetroactivelyApproved() {
        proof = null;
        record(1, true);
        assertThat(reason()).isEqualTo("AGE_UNVERIFIED");
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isZero();
        proof = new SyntheticEvidence(1, Age.FOURTEEN_OR_OLDER, true);
        runAt(OPENS);
        assertThat(states()).containsExactly("REVIEW");
        assertThat(sent).isEmpty();
    }

    private enum InvalidEvidence {
        AGE_UNKNOWN, MARKETING_NOT_SELECTED, GUARDIAN_ONLY, NO_REPLY, MEMBERSHIP_ONLY, NO_RELATIONSHIP, DIFFERENT_CHILD,
        DIFFERENT_GUARDIAN, UNAUTHENTICATED_REPLY, EXPIRED
    }

    @ParameterizedTest
    @EnumSource(InvalidEvidence.class)
    void incompleteOrUnrelatedEvidenceCannotAuthorizeEmailMarketing(InvalidEvidence problem) {
        var evidence = guardianApproval(1);
        switch (problem) {
            case AGE_UNKNOWN -> evidence = new SyntheticEvidence(1, Age.UNKNOWN, true);
            case MARKETING_NOT_SELECTED -> evidence = new SyntheticEvidence(1, Age.FOURTEEN_OR_OLDER, false);
            case GUARDIAN_ONLY -> evidence = guardianApproval(1, false);
            case NO_REPLY -> evidence.reply = null;
            case MEMBERSHIP_ONLY -> evidence.guardianAgreedToMarketing = false;
            case NO_RELATIONSHIP -> evidence.relationship = null;
            case DIFFERENT_CHILD -> evidence.relationship = new GuardianScope(8, 1, evidence.request.guardian());
            case DIFFERENT_GUARDIAN -> evidence.reply = new GuardianScope(7, 1, "other@example.test");
            case UNAUTHENTICATED_REPLY -> evidence.replyAuthenticated = false;
            case EXPIRED -> evidence.validUntil = now;
        }
        proof = evidence;
        record(1, true);
        assertThat(states()).containsExactly("REVIEW");
        assertThat(reason()).isEqualTo("CONSENT_UNVERIFIED");
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isZero();
        runAt(OPENS);
        assertThat(sent).isEmpty();
    }

    @Test
    void rechecksGuardianEvidenceAtHandoffAndBeforeRetry() {
        var evidence = guardianApproval(1);
        proof = evidence;
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        assertThat(sent).hasSize(1);
        evidence.relationship = null;
        now = now.plusSeconds(60);
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("REVIEW");
        assertThat(reason()).isEqualTo("CONSENT_UNVERIFIED");
    }

    @Test
    void evidenceExpiringAtHandoffBlocksDelivery() {
        var evidence = guardianApproval(1);
        evidence.validUntil = Instant.parse(OPENS);
        proof = evidence;
        record(1, true);
        assertThat(states()).containsExactly("WAITING");
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(reason()).isEqualTo("CONSENT_UNVERIFIED");
    }

    @Test
    void approvedChildReceivesOnlyTheFirstNoticeWhenGuardianWithdrawsBeforeYearFour() {
        var evidence = guardianApproval(1);
        proof = evidence;
        record(1, true);
        runAt(OPENS);
        assertThat(sent).hasSize(1);
        assertThat(sent.element().recipient()).isEqualTo(ADDRESS);
        assertThat(sent.element().payload().body()).doesNotContain(evidence.request.guardian());
        evidence.withdrawn = true;
        runAt("2028-01-30T00:00:00Z");
        assertThat(states()).containsExactly("SIMULATED", "REVIEW");
        assertThat(sent).hasSize(1);
    }

    @Test
    void newConsentCannotReuseTheGuardianReplyFromAWithdrawnRound() {
        var previous = guardianApproval(1);
        proof = previous;
        record(1, true);
        record(2, false);
        var replayed = guardianApproval(3);
        replayed.reply = previous.reply;
        proof = replayed;
        record(3, true);
        assertThat(states()).containsExactly("STOPPED", "REVIEW");
        record(4, false);
        proof = guardianApproval(5);
        record(5, true);
        runAt(OPENS);
        assertThat(states()).containsExactly("STOPPED", "REVIEW", "SIMULATED", "WAITING");
        assertThat(sent).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"kakao_77@kakao.local", "withdrawn-7@reserve.invalid", "bad", "user@example.test\nBcc: x"})
    void blocksPlaceholderAndInvalidAddresses(String email) {
        assertThat(ConsentNoticeStore.validAddress(email, false)).isFalse();
        assertThat(ConsentNoticeStore.validAddress(email, true)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"status='BANNED'", "status='SUSPENDED'", "deleted_at=CURRENT_TIMESTAMP",
            "status='SUSPENDED',account_recovery_digest='protected'", "marketing_agreed=FALSE", "terms_agreed=FALSE"})
    void rejectsAccountsThatBecameIneligible(String change) {
        record(1, true);
        db.update("UPDATE member SET " + change + " WHERE member_id = 7");
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("STOPPED");
    }

    private void protect(boolean active) {
        db.update("UPDATE member SET account_recovery_digest = ? WHERE member_id = 7", active ? "protected" : null);
    }

    private void assertHeldUntil(Instant next) {
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("WAITING");
        assertThat(db.queryForObject("SELECT attempts FROM marketing_consent_notice", Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT next_ms FROM marketing_consent_notice", Long.class))
                .isEqualTo(next.toEpochMilli());
        verifyNoInteractions(limits);
    }

    @Test
    void waitsForTheActualEndOfATemporarySuspensionWithoutSpendingQuota() {
        record(1, true);
        Instant end = Instant.parse(OPENS).plus(Duration.ofHours(1));
        db.update("UPDATE member SET status='SUSPENDED', suspended_until=? WHERE member_id=7",
                LocalDateTime.ofInstant(end, clock.getZone()));
        runAt(OPENS);
        assertHeldUntil(end.plusMillis(1));
        runAt(end.toString());
        assertThat(sent).isEmpty();
        runAt(end.plusMillis(1).toString());
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @Test
    void onlyResumesAfterAccountProtectionAndAnyExtendedSuspensionBothEnd() {
        record(1, true);
        protect(true);
        runAt(OPENS);
        Instant next = now.plus(Duration.ofHours(6));
        assertHeldUntil(next);
        protect(false);
        Instant end = next.plusSeconds(600);
        db.update("UPDATE member SET status='SUSPENDED', suspended_until=? WHERE member_id=7",
                LocalDateTime.ofInstant(end, clock.getZone()));
        runAt(next.toString());
        assertHeldUntil(end.plusMillis(1));
        runAt(end.plusMillis(1).toString());
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void rechecksAtHandoffAndStopsIfProofOrAddressChangedWhileProtected(boolean addressChanged) {
        var evidence = guardianApproval(1);
        proof = evidence;
        record(1, true);
        now = Instant.parse(OPENS);
        var job = store.claim(store.due(1).getFirst()).orElseThrow();
        protect(true);
        assertThat(store.begin(job, "hash")).isNull();
        Instant next = now.plus(Duration.ofHours(6));
        assertHeldUntil(next);
        if (addressChanged) db.update("UPDATE member SET email='changed@example.test' WHERE member_id=7");
        else evidence.withdrawn = true;
        runAt(next.toString());
        assertThat(states()).containsExactly("REVIEW");
        assertThat(reason()).isEqualTo(addressChanged ? "ADDRESS_CHANGED" : "CONSENT_UNVERIFIED");
        protect(false);
        runAt(DEADLINE);
        assertThat(sent).isEmpty();
        verifyNoInteractions(limits);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void withdrawalImmediatelyCancelsHeldNotices(boolean accountDeleted) {
        record(1, true);
        protect(true);
        runAt(OPENS);
        if (accountDeleted) store.withdrawn(new MemberWithdrawn(7L));
        else record(2, false);
        assertThat(states()).containsExactly("STOPPED");
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isZero();
        protect(false);
        runAt(DEADLINE);
        assertThat(sent).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void makesOneFinalCheckBeforeMidnightAndNeverSendsLate(boolean released) {
        record(1, true);
        protect(true);
        Instant deadline = Instant.parse(DEADLINE);
        runAt(deadline.minusSeconds(120).toString());
        assertHeldUntil(deadline.minusSeconds(60));
        if (released) protect(false);
        runAt(deadline.minusSeconds(60).toString());
        if (!released) assertHeldUntil(deadline);
        runAt(DEADLINE);
        protect(false);
        runAt(deadline.plusSeconds(60).toString());
        assertThat(sent).hasSize(released ? 1 : 0);
        assertThat(states()).containsExactly(released ? "SIMULATED" : "MISSED", "WAITING");
        assertThat(db.queryForList("SELECT due_on FROM marketing_consent_notice ORDER BY due_on", String.class))
                .containsExactly("2026-02-28", "2028-02-29");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void protectionNeverExtendsAnUncertainProviderWindowOrTheNoticeDeadline(boolean nearDeadline) {
        record(1, true);
        Instant deadline = Instant.parse(DEADLINE);
        now = nearDeadline ? deadline.minusSeconds(120) : Instant.parse(OPENS);
        Instant last = nearDeadline ? deadline : now.plus(Duration.ofHours(23));
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        protect(true);
        runAt(now.plusSeconds(5).toString());
        assertThat(states()).containsExactly("WAITING");
        assertThat(db.queryForObject("SELECT attempts FROM marketing_consent_notice", Integer.class)).isOne();
        runAt(last.toString());
        assertThat(states()).containsExactly("REVIEW", "WAITING");
        assertThat(reason()).isEqualTo(nearDeadline ? "DEADLINE" : "CHECK_PROVIDER");
        assertThat(sent).hasSize(1);
    }

    @Test
    void rejectsAnAddressChangeEvenWhenTheOriginalAddressBelongsToANewMember() {
        record(1, true);
        db.update("UPDATE member SET email='changed@example.test' WHERE member_id=7");
        db.update("INSERT INTO member (member_id, email, marketing_agreed) VALUES (8,?,TRUE)", ADDRESS);
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(reason()).isEqualTo("ADDRESS_CHANGED");
        assertThat(store.missingEvidence()).isEqualTo(2L);
    }

    @Test
    void separatesReconsentAndImmediatelyCancelsOnWithdrawal() {
        record(1, true);
        now = Instant.parse("2025-01-03T00:00:00Z");
        record(2, false);
        proof = new SyntheticEvidence(3, Age.FOURTEEN_OR_OLDER, true);
        record(3, true);
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("STOPPED", "WAITING");
        runAt("2026-12-10T00:00:00Z");
        assertThat(sent).hasSize(1);
        assertThat(sent.element().payload().body()).contains("2025년 1월 3일");
        store.withdrawn(new MemberWithdrawn(7L));
        assertThat(states()).containsExactly("STOPPED", "SIMULATED", "STOPPED");
        assertThat(db.queryForObject("SELECT COUNT(recipient_tag) FROM marketing_consent_notice", Long.class)).isZero();
    }

    @Test
    void manualSchemaPreventsDuplicateCyclesAndRequestsAndRequiresTheirConsentHistory() {
        record(1, true);
        String request = db.queryForObject("SELECT request_id FROM marketing_consent_notice", String.class);
        LocalDate day = LocalDate.of(2024, 2, 29);
        String insert = """
                INSERT INTO marketing_consent_notice
                    (history_id,due_on,local_only,consent_on,request_id,state,next_ms)
                VALUES (?,?,TRUE,?,?,'WAITING',0)
                """;
        String other = UUID.randomUUID().toString();
        assertThatThrownBy(() -> db.update(insert, 1, day.plusYears(2), day, other))
                .isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> db.update(insert, 1, day.plusYears(4), day, request))
                .isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> db.update(insert, 99, day.plusYears(2), day, other))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(states()).containsExactly("WAITING");
        db.update("DELETE FROM marketing_consent_history WHERE marketing_consent_history_id = 1");
        assertThat(states()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void lockedHandoffReadsCurrentMemberAndHistoryEvenAfterAnEarlierSnapshot(boolean changeAddress) {
        record(1, true);
        now = Instant.parse(OPENS);
        var job = store.claim(store.due(1).getFirst()).orElseThrow();
        var independent = new TransactionTemplate(tx);
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        new TransactionTemplate(tx).executeWithoutResult(status -> {
            assertThat(db.queryForObject("SELECT email FROM member WHERE member_id=7", String.class)).isEqualTo(ADDRESS);
            assertThat(db.queryForObject("SELECT agreed FROM marketing_consent_history", Boolean.class)).isTrue();
            // 알림 상태는 그대로 두고 다른 연결에서 수신자 또는 최신 이력만 바꿔 잠금 조회를 검증해요.
            independent.executeWithoutResult(other -> {
                if (changeAddress) db.update("UPDATE member SET email='changed@example.test' WHERE member_id=7");
                else db.update("INSERT INTO marketing_consent_history VALUES (2,7,FALSE,CURRENT_TIMESTAMP)");
            });
            assertThat(store.begin(job, "hash")).isNull();
        });
        assertThat(states()).containsExactly(changeAddress ? "REVIEW" : "STOPPED");
        assertThat(reason()).isEqualTo(changeAddress ? "ADDRESS_CHANGED" : "INACTIVE_OR_REVOKED");
        assertThat(db.queryForObject("SELECT attempts FROM marketing_consent_notice", Integer.class)).isZero();
    }

    @Test
    void withdrawalBetweenClaimAndHandoffInvalidatesTheLeaseAndAllFollowUps() {
        record(1, true);
        now = Instant.parse(OPENS);
        var job = store.claim(store.due(1).getFirst()).orElseThrow();
        record(2, false);
        assertThat(store.begin(job, "hash")).isNull();
        store.defer(job, 0);
        runAt(DEADLINE);
        assertThat(states()).containsExactly("STOPPED");
        assertThat(reason()).isEqualTo("CONSENT_ENDED");
        assertThat(sent).isEmpty();
        assertThat(db.queryForObject("SELECT attempts FROM marketing_consent_notice", Integer.class)).isZero();
    }

    @Test
    void concurrentWorkersCanOnlyHandoffOnce() throws Exception {
        record(1, true);
        now = Instant.parse(OPENS);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(4)) {
            var workers = IntStream.range(0, 4).mapToObj(i -> pool.submit(() -> {
                start.await();
                worker(BulkMailTransport.simulation()).tick();
                return true;
            })).toList();
            start.countDown();
            for (var result : workers) assertThat(result.get()).isTrue();
        }
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @Test
    void expiredOwnerCannotTransmitWithAStaleToken() {
        record(1, true);
        now = Instant.parse(OPENS);
        var old = store.claim(store.due(1).getFirst()).orElseThrow();
        now = now.plusMillis(BulkMailStore.LEASE_MS);
        var current = store.claim(old.id()).orElseThrow();
        assertThat(store.begin(old, "hash")).isNull();
        store.defer(old, 0);
        assertThat(store.begin(current, "hash")).isEqualTo(ADDRESS);
    }

    // 시도 커밋을 마친 뒤 실행자가 전송으로 돌아오기까지의 구간만 지연시켜요.
    private void afterAttemptCommit(Runnable change) {
        store = spy(store);
        doAnswer(call -> {
            Object email = call.callRealMethod();
            assertThat(email).isEqualTo(ADDRESS);
            change.run();
            return email;
        }).doCallRealMethod().when(store).begin(any(ConsentNoticeStore.Job.class), anyString());
    }

    private enum HandoffChange { WITHDRAW, GUARDIAN, ADDRESS, NEW_HISTORY, DATE }

    @ParameterizedTest
    @EnumSource(HandoffChange.class)
    void changesAfterTheAttemptCommitPreventHandoff(HandoffChange change) {
        var evidence = guardianApproval(1);
        proof = evidence;
        record(1, true);
        afterAttemptCommit(() -> {
            switch (change) {
                case WITHDRAW -> record(2, false);
                case GUARDIAN -> evidence.withdrawn = true;
                case ADDRESS -> db.update("UPDATE member SET email='changed@example.test' WHERE member_id=7");
                case NEW_HISTORY -> db.update("INSERT INTO marketing_consent_history VALUES (2,7,TRUE,CURRENT_TIMESTAMP)");
                case DATE -> db.update("UPDATE marketing_consent_history SET created_at=?",
                        LocalDate.of(2024, 3, 3).atStartOfDay());
            }
        });
        runAt(OPENS);
        runAt(DEADLINE);
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("REVIEW");
        assertThat(reason()).isEqualTo(switch (change) {
            case WITHDRAW -> "CONSENT_ENDED";
            case GUARDIAN -> "CONSENT_UNVERIFIED";
            case DATE -> "DATE_UNVERIFIED";
            case ADDRESS, NEW_HISTORY -> "HANDOFF_CHANGED";
        });
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aSlowAttemptCommitCannotCrossMidnightOrTheProviderWindow(boolean midnight) {
        record(1, true);
        now = Instant.parse(OPENS);
        if (!midnight) worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        Instant limit = midnight ? Instant.parse(DEADLINE) : now.plus(Duration.ofHours(23));
        afterAttemptCommit(() -> now = limit);
        runAt(limit.minusMillis(1).toString());
        assertThat(sent).hasSize(midnight ? 0 : 1);
        assertThat(states()).containsExactly(midnight ? "MISSED" : "REVIEW", "WAITING");
        assertThat(reason()).isEqualTo(midnight ? "DEADLINE" : "CHECK_PROVIDER");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aPausedOwnerCannotSendAfterExpiryEvenBeforeAnotherClaim(boolean reclaim) {
        record(1, true);
        afterAttemptCommit(() -> {
            now = now.plusMillis(BulkMailStore.LEASE_MS);
            if (reclaim) assertThat(store.claim(store.due(1).getFirst())).isPresent();
        });
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("SENDING");
        runAt(now.plusMillis(BulkMailStore.LEASE_MS).toString());
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @Test
    void rateLimitDoesNotSpendAnAttemptAndAmbiguousRetryUsesTheSameKey() {
        record(1, true);
        doThrow(ResourceLimitException.exceeded("메일", 60_000)).doNothing().when(limits).adminMail(0L);
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(db.queryForObject("SELECT attempts FROM marketing_consent_notice", Integer.class)).isZero();
        now = now.plusSeconds(60);
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        now = now.plusSeconds(5);
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(2);
        assertThat(sent.stream().map(BulkMailStore.Job::id).distinct()).hasSize(1);
        assertThat(states()).containsExactly("SIMULATED", "WAITING");
    }

    @ParameterizedTest
    @ValueSource(strings = {"claimed", "deferred", "revoked", "notAttempted", "accepted", "review", "wrongHash"})
    void lateAcknowledgmentBelongsToTheRequestEvenAfterLeaseHandoff(String next) {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> {
            now = now.plusMillis(BulkMailStore.LEASE_MS);
            var successor = store.claim(job.id()).orElseThrow();
            switch (next) {
                case "deferred" -> store.defer(successor, now.plusSeconds(1).toEpochMilli());
                case "revoked" -> record(2, false);
                case "notAttempted" -> store.accepted(successor, successor.payloadHash(), "other-provider");
                case "accepted", "wrongHash" -> {
                    String hash = successor.payloadHash();
                    assertThat(store.begin(successor, hash)).isEqualTo(ADDRESS);
                    store.accepted(successor, "wrongHash".equals(next) ? "not-the-same" : hash, "other-provider");
                }
                case "review" -> store.finish(successor, "REVIEW", "CHECK_PROVIDER", true);
            }
            return new BulkMailTransport.Response(ACCEPTED, "first-provider");
        }).tick();
        runAt(now.plusSeconds(240).toString());

        assertThat(sent).hasSize(1);
        if ("revoked".equals(next)) assertThat(states()).containsExactly("SIMULATED");
        else assertThat(states()).containsExactly("SIMULATED", "WAITING");
        assertThat(db.queryForObject("SELECT provider_id FROM marketing_consent_notice WHERE attempts > 0", String.class))
                .isEqualTo("accepted".equals(next) ? "other-provider" : "first-provider");
    }

    @Test
    void revocationWhileAwaitingProviderKeepsAcknowledgmentWithoutANewSchedule() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> {
            record(2, false);
            return new BulkMailTransport.Response(ACCEPTED, "provider-id");
        }).tick();
        assertThat(states()).containsExactly("SIMULATED");
        assertThat(db.queryForObject("SELECT provider_id FROM marketing_consent_notice", String.class)).isEqualTo("provider-id");
    }

    @Test
    void revocationStopsUncertainRetries() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        record(2, false);
        now = now.plusSeconds(60);
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(1);
        assertThat(states()).containsExactly("REVIEW");
    }

    @Test
    void providerWindowStopsAfterAnUncertainCrash() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> { throw new IllegalStateException("synthetic"); }).tick();
        now = now.plus(Duration.ofHours(23));
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(1);
        assertThat(reason()).isEqualTo("CHECK_PROVIDER");
        assertThat(states()).containsExactly("REVIEW", "WAITING");
        assertThat(store.alerts(LocalDate.of(2026, 1, 30))).isEqualTo(new ConsentNoticeStore.Alerts(0, 0, 1));
    }

    @Test
    void doesNotRetryTheSameRequestWithADifferentSenderTemplate() {
        record(1, true);
        now = Instant.parse(OPENS);
        worker((job, messageId) -> new BulkMailTransport.Response(RETRY, null)).tick();
        when(mail.buildReplyHtml(anyString())).thenReturn("<p>변경된 발송 서식</p>");
        now = now.plusSeconds(60);
        worker(BulkMailTransport.simulation()).tick();
        assertThat(sent).hasSize(1);
        assertThat(reason()).isEqualTo("CHECK_PROVIDER");
    }

    @Test
    void doesNotUseANewerConsentEvenIfTheMarketingFlagStayedOn() {
        record(1, true);
        db.update("INSERT INTO marketing_consent_history VALUES (2,7,TRUE,CURRENT_TIMESTAMP)");
        runAt(OPENS);
        assertThat(sent).isEmpty();
        assertThat(states()).containsExactly("STOPPED");
        assertThat(store.missingEvidence()).isOne();
    }
}
