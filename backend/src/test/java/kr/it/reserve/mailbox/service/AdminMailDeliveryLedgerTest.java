package kr.it.reserve.mailbox.service;

import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import kr.it.reserve.audit.service.AuditLogService;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.mailbox.dto.ComposeMailRequest;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import kr.it.reserve.global.error.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static org.mockito.Mockito.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AdminMailDeliveryLedgerTest {
    private static final String KEY = "compose:42:64020b70-5041-4602-a7aa-181985fed4e7";
    private static final String FINGERPRINT = "a".repeat(64);
    private JdbcTemplate jdbc;
    private TransactionTemplate request;
    private TransactionTemplate otherRequest;
    private AdminMailDeliveryLedger ledger;

    @BeforeEach
    void setUp() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(source);
        jdbc.execute(new ClassPathResource("db/manual/admin-mail-delivery.sql").getContentAsString(StandardCharsets.UTF_8));
        var manager = new DataSourceTransactionManager(source);
        ledger = new AdminMailDeliveryLedger(jdbc, manager, true);
        request = new TransactionTemplate(manager);
        otherRequest = new TransactionTemplate(manager);
        otherRequest.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Test
    void reusesTheCommittedResultAndRejectsAChangedMessage() {
        request.executeWithoutResult(status -> ledger.begin(KEY, () -> FINGERPRINT).orElseThrow().enterTransport());

        assertThat(currentState()).isEqualTo("SENT");
        request.executeWithoutResult(status -> assertThat(ledger.begin(KEY, () -> FINGERPRINT)).isEmpty());
        assertConflict(() -> request.executeWithoutResult(status -> ledger.begin(KEY, () -> "b".repeat(64))));
    }

    @Test
    void holdsTheClaimAcrossASecondRequestAndAnAmbiguousRollback() {
        request.executeWithoutResult(status -> {
            var attempt = ledger.begin(KEY, () -> FINGERPRINT).orElseThrow();
            assertConflict(() -> otherRequest.executeWithoutResult(other -> ledger.begin(KEY, () -> FINGERPRINT)));
            attempt.enterTransport();
            status.setRollbackOnly();
        });

        assertThat(currentState()).isEqualTo("UNCERTAIN");
        assertConflict(() -> request.executeWithoutResult(status -> ledger.begin(KEY, () -> FINGERPRINT)));
    }

    @Test
    void releasesTheRequestWhenTheTransactionFailsBeforeTheTransport() {
        request.executeWithoutResult(status -> {
            assertThat(ledger.begin(KEY, () -> FINGERPRINT)).isPresent();
            status.setRollbackOnly();
        });

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM admin_mail_delivery", Integer.class)).isZero();
        request.executeWithoutResult(status -> assertThat(ledger.begin(KEY, () -> FINGERPRINT)).isPresent());
    }

    @Test
    void onlyOneMatchingMarketingRequestCanRetryBeforeTransport() {
        request.executeWithoutResult(status -> {
            ledger.begin(KEY, true, () -> FINGERPRINT).orElseThrow();
            status.setRollbackOnly();
        });
        assertThat(currentState()).isEqualTo("UNSENT");
        assertConflict(() -> request.executeWithoutResult(status -> ledger.begin(KEY, true, () -> "b".repeat(64))));
        request.executeWithoutResult(status -> {
            var retry = ledger.begin(KEY, true, () -> FINGERPRINT).orElseThrow();
            assertConflict(() -> otherRequest.executeWithoutResult(other -> ledger.begin(KEY, true, () -> FINGERPRINT)));
            retry.enterTransport();
            status.setRollbackOnly();
        });
        assertThat(currentState()).isEqualTo("UNCERTAIN");
        assertConflict(() -> request.executeWithoutResult(status -> ledger.begin(KEY, true, () -> FINGERPRINT)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"unverified@example.test", " Unverified@EXAMPLE.test "})
    void missingMarketingFlagChecksConsentBeforeCreatingAnyDelivery(String input) {
        var sender = mock(JavaMailSender.class);
        var limits = mock(ResourceRateLimiter.class);
        var recipients = mock(MarketingMailRecipients.class);
        var service = new AdminMailService(mock(AdminSentMailRepository.class), sender, recipients,
                mock(AuditLogService.class), limits, mock(SupportMailPhotos.class), ledger, mock(AdminMailArchive.class));
        var draft = new ComposeMailRequest();
        ReflectionTestUtils.setField(draft, "toEmail", input);
        assertThatThrownBy(() -> service.compose(1, UUID.randomUUID(), draft, List.of()))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        verify(recipients).consent("unverified@example.test");
        verifyNoInteractions(sender, limits);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM admin_mail_delivery", Integer.class)).isZero();
    }

    private MarketingMailRecipients marketingRecipients() {
        request.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        jdbc.execute("""
                CREATE TABLE member (member_id BIGINT PRIMARY KEY, email VARCHAR(255) UNIQUE, mail_address_version VARCHAR(36),
                    marketing_agreed BOOLEAN DEFAULT TRUE, terms_agreed BOOLEAN DEFAULT TRUE,
                    status VARCHAR(16) DEFAULT 'ACTIVE', suspended_until TIMESTAMP,
                    deleted_at TIMESTAMP, account_recovery_digest VARCHAR(64))
                """);
        jdbc.execute("""
                CREATE TABLE marketing_consent_history (marketing_consent_history_id BIGINT PRIMARY KEY,
                    member_id BIGINT NOT NULL, agreed BOOLEAN NOT NULL)
                """);
        jdbc.update("INSERT INTO member (member_id,email,mail_address_version) VALUES (7,'recipient@example.test',?)",
                UUID.randomUUID().toString());
        jdbc.update("INSERT INTO marketing_consent_history VALUES (10,7,TRUE)");
        var proxy = new ProxyFactory(new MarketingMailRecipients(jdbc));
        proxy.addAdvice(new TransactionInterceptor(request.getTransactionManager(), new AnnotationTransactionAttributeSource()));
        return (MarketingMailRecipients) proxy.getProxy();
    }

    private Runnable compose(JavaMailSender sender, MarketingMailRecipients recipients, boolean marketing) {
        jdbc.execute("CREATE TABLE prepared_mail (id INT PRIMARY KEY)");
        AdminMailArchive archive = (mail, inquiryId, messageId, html) -> {
            jdbc.update("INSERT INTO prepared_mail VALUES (1)");
            return null;
        };
        var service = new AdminMailService(mock(AdminSentMailRepository.class), sender, recipients,
                mock(AuditLogService.class), mock(ResourceRateLimiter.class), mock(SupportMailPhotos.class), ledger, archive);
        ReflectionTestUtils.setField(service, "fromEmail", "support@example.test");
        ReflectionTestUtils.setField(service, "fromName", "RESERVE");
        var draft = new ComposeMailRequest();
        ReflectionTestUtils.setField(draft, "toEmail", "Recipient@EXAMPLE.test");
        ReflectionTestUtils.setField(draft, "subject", "subject");
        ReflectionTestUtils.setField(draft, "body", "body");
        ReflectionTestUtils.setField(draft, "marketing", marketing);
        UUID id = UUID.fromString(KEY.substring(KEY.lastIndexOf(':') + 1));
        return () -> request.executeWithoutResult(status -> service.compose(42L, id, draft, List.of()));
    }

    @Test
    void aMissingAddressVersionCannotStartAnAdvertisingDelivery() {
        var sender = mock(JavaMailSender.class);
        var send = compose(sender, marketingRecipients(), true);
        jdbc.update("UPDATE member SET mail_address_version = NULL WHERE member_id = 7");
        assertThatThrownBy(send::run).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        verifyNoInteractions(sender);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM admin_mail_delivery", Integer.class)).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"withdrawn", "renewed", "replaced", "changed", "suspended", "unverified", "verifiedAgain", "returned"})
    void rechecksConsentAndBindsTheUnsentRequestToItsOriginalRecipient(String change) {
        var sender = mock(JavaMailSender.class);
        var send = compose(sender, marketingRecipients(), true);
        when(sender.createMimeMessage()).thenAnswer(call -> {
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM prepared_mail", Integer.class)).isOne();
            otherRequest.executeWithoutResult(status -> {
                switch (change) {
                    case "withdrawn" -> jdbc.update("UPDATE member SET marketing_agreed = FALSE WHERE member_id = 7");
                    case "renewed" -> jdbc.update("INSERT INTO marketing_consent_history VALUES (11,7,FALSE),(12,7,TRUE)");
                    case "replaced" -> {
                        jdbc.update("UPDATE member SET deleted_at = CURRENT_TIMESTAMP, email = 'former@example.invalid' WHERE member_id = 7");
                        jdbc.update("INSERT INTO member (member_id,email,mail_address_version) VALUES (8,'recipient@example.test',?)",
                                UUID.randomUUID().toString());
                        jdbc.update("INSERT INTO marketing_consent_history VALUES (11,8,TRUE)");
                    }
                    case "changed" -> jdbc.update("UPDATE member SET email = 'changed@example.test' WHERE member_id = 7");
                    case "suspended" -> jdbc.update("UPDATE member SET status = 'SUSPENDED' WHERE member_id = 7");
                    case "unverified" -> jdbc.update("UPDATE member SET mail_address_version = NULL WHERE member_id = 7");
                    case "verifiedAgain" -> jdbc.update("UPDATE member SET mail_address_version = ? WHERE member_id = 7",
                            UUID.randomUUID().toString());
                    case "returned" -> {
                        jdbc.update("UPDATE member SET email = 'changed@example.test', mail_address_version = ? WHERE member_id = 7",
                                UUID.randomUUID().toString());
                        jdbc.update("UPDATE member SET email = 'recipient@example.test', mail_address_version = ? WHERE member_id = 7",
                                UUID.randomUUID().toString());
                    }
                    default -> throw new AssertionError(change);
                }
            });
            return new MimeMessage((Session) null);
        });
        assertThatThrownBy(send::run).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        if (List.of("renewed", "replaced", "verifiedAgain", "returned").contains(change)) assertConflict(send);
        verify(sender).createMimeMessage();
        verify(sender, never()).send(any(MimeMessage.class));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM prepared_mail", Integer.class)).isZero();
        assertThat(currentState()).isEqualTo("UNSENT");
    }

    @Test
    void liftingATemporaryHoldAllowsTheSameVerifiedRecipientToRetryOnce() {
        var sender = mock(JavaMailSender.class);
        var send = compose(sender, marketingRecipients(), true);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenAnswer(call -> {
            otherRequest.executeWithoutResult(status -> jdbc.update("UPDATE member SET status = 'SUSPENDED' WHERE member_id = 7"));
            return new MimeMessage((Session) null);
        }).thenReturn(message);
        assertThatThrownBy(send::run).isInstanceOf(ResponseStatusException.class);
        assertThat(currentState()).isEqualTo("UNSENT");
        jdbc.update("UPDATE member SET status = 'ACTIVE' WHERE member_id = 7");
        send.run();
        send.run();
        verify(sender).send(message);
        assertThat(currentState()).isEqualTo("SENT");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM prepared_mail", Integer.class)).isOne();
    }

    @Test
    void sendsOnceWithoutLockingTheRecipientDuringTransport() {
        var sender = mock(JavaMailSender.class);
        var send = compose(sender, marketingRecipients(), true);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenReturn(message);
        doAnswer(call -> {
            otherRequest.executeWithoutResult(status ->
                    jdbc.update("UPDATE member SET suspended_until = CURRENT_TIMESTAMP WHERE member_id = 7"));
            return null;
        }).when(sender).send(message);
        send.run();
        send.run();
        verify(sender).send(message);
        assertThat(currentState()).isEqualTo("SENT");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM prepared_mail", Integer.class)).isOne();
    }

    @Test
    void nonMarketingComposeDoesNotQueryAdvertisingConsent() throws Exception {
        var sender = mock(JavaMailSender.class);
        var recipients = mock(MarketingMailRecipients.class);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenReturn(message);
        compose(sender, recipients, false).run();
        verifyNoInteractions(recipients);
        verify(sender).send(message);
        assertThat(message.getAllRecipients()[0].toString()).isEqualTo("recipient@example.test");
        assertThat(currentState()).isEqualTo("SENT");
    }

    @Test
    void aLostTransportResponseKeepsTheInquiryClaimAndChargesOnlyOneSend() {
        var sender = mock(JavaMailSender.class);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenReturn(message);
        doThrow(new MailSendException("Synthetic transport interruption")).when(sender).send(message);
        var limits = mock(ResourceRateLimiter.class);
        var service = new AdminMailService(mock(AdminSentMailRepository.class), sender, mock(MarketingMailRecipients.class),
                mock(AuditLogService.class), limits, mock(SupportMailPhotos.class), ledger, mock(AdminMailArchive.class));
        ReflectionTestUtils.setField(service, "fromEmail", "support@example.test");
        ReflectionTestUtils.setField(service, "fromName", "RESERVE");
        Runnable send = () -> request.executeWithoutResult(status -> service.sendInquiryReply(42L, 11L,
                "recipient@example.test", "subject", "body", false, null, List.of()));

        assertThatThrownBy(send::run).isInstanceOf(ResponseStatusException.class);
        assertThat(jdbc.queryForObject("SELECT state FROM admin_mail_delivery WHERE request_key = 'inquiry:11'", String.class))
                .isEqualTo("UNCERTAIN");
        assertConflict(send);
        verify(sender).send(message);
        verify(limits).adminMail(42L);
    }

    @Test
    void disabledLedgerSkipsTheFingerprintAndDoesNotRequireItsTableOrTransaction() {
        var disabled = new AdminMailDeliveryLedger(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()), false);
        jdbc.execute("DROP TABLE admin_mail_delivery");
        assertThat(disabled.begin(KEY, () -> { throw new AssertionError("Unexpected fingerprint"); })).isPresent();
        assertThat(disabled.begin(KEY, true, () -> { throw new AssertionError("Unexpected fingerprint"); })).isPresent();
    }

    @Test
    void aVerifiedRecipientCanReceiveMarketingWithTheLedgerDisabled() {
        ledger = new AdminMailDeliveryLedger(jdbc, request.getTransactionManager(), false);
        var sender = mock(JavaMailSender.class);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenReturn(message);
        compose(sender, marketingRecipients(), true).run();
        verify(sender).send(message);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM admin_mail_delivery", Integer.class)).isZero();
    }

    private String currentState() {
        return jdbc.queryForObject("SELECT state FROM admin_mail_delivery WHERE request_key = ?", String.class, KEY);
    }

    private static void assertConflict(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(BusinessException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }
}
