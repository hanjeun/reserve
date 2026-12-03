package kr.it.reserve.mailbox.service;

import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import kr.it.reserve.audit.service.AuditLogService;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.member.repository.MemberRepository;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import kr.it.reserve.global.error.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.TransactionDefinition;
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
    void aLostTransportResponseKeepsTheInquiryClaimAndChargesOnlyOneSend() {
        var sender = mock(JavaMailSender.class);
        var message = new MimeMessage((Session) null);
        when(sender.createMimeMessage()).thenReturn(message);
        doThrow(new MailSendException("Synthetic transport interruption")).when(sender).send(message);
        var limits = mock(RateLimiter.class);
        when(limits.tryConsume("42", RateLimiter.Policy.ADMIN_MAIL_SEND)).thenReturn(true);
        var service = new AdminMailService(mock(AdminSentMailRepository.class), sender, mock(MemberRepository.class),
                mock(AuditLogService.class), limits, mock(SupportMailPhotos.class), ledger);
        ReflectionTestUtils.setField(service, "fromEmail", "support@example.test");
        ReflectionTestUtils.setField(service, "fromName", "RESERVE");
        Runnable send = () -> request.executeWithoutResult(status -> service.sendInquiryReply(42L, 11L,
                "recipient@example.test", "subject", "body", false, null, List.of()));

        assertThatThrownBy(send::run).isInstanceOf(ResponseStatusException.class);
        assertThat(jdbc.queryForObject("SELECT state FROM admin_mail_delivery WHERE request_key = 'inquiry:11'", String.class))
                .isEqualTo("UNCERTAIN");
        assertConflict(send);
        verify(sender).send(message);
        verify(limits).tryConsume("42", RateLimiter.Policy.ADMIN_MAIL_SEND);
    }

    @Test
    void disabledLedgerSkipsTheFingerprintAndDoesNotRequireItsTableOrTransaction() {
        var disabled = new AdminMailDeliveryLedger(jdbc, new DataSourceTransactionManager(jdbc.getDataSource()), false);
        jdbc.execute("DROP TABLE admin_mail_delivery");
        assertThat(disabled.begin(KEY, () -> { throw new AssertionError("Unexpected fingerprint"); })).isPresent();
    }

    private String currentState() {
        return jdbc.queryForObject("SELECT state FROM admin_mail_delivery WHERE request_key = ?", String.class, KEY);
    }

    private static void assertConflict(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(BusinessException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }
}
