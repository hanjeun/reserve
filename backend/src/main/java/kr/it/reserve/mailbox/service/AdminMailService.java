package kr.it.reserve.mailbox.service;

import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.audit.service.AuditLogService;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.global.common.EmailAddress;
import kr.it.reserve.global.common.PageRequests;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.mailbox.dto.AdminSentMailResponse;
import kr.it.reserve.mailbox.dto.AdminSentMailSummary;
import kr.it.reserve.mailbox.dto.ComposeMailRequest;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.mailbox.service.MarketingMailRecipients.Consent;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mail.MailException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.multipart.MultipartFile;

import java.io.UnsupportedEncodingException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

/**
 * 관리자 메일 발송 — 발송 전용 서비스.
 * (수신 웹훅 처리는 제거됨 — 문의는 Inquiry 도메인이 대신 담당)
 */
@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class AdminMailService {

    private static final String FONT_FAMILY =
            "Pretendard, 'Pretendard Variable', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";

    private final AdminSentMailRepository sentMailRepository;
    private final JavaMailSender mailSender;
    private final MarketingMailRecipients marketingRecipients;
    private final AuditLogService auditLogService;
    private final ResourceRateLimiter resourceLimits;
    private final SupportMailPhotos mailPhotos;
    private final AdminMailDeliveryLedger deliveries;
    private final AdminMailArchive archive;

    @Value("${mail.from:${mail.username}}")
    private String fromEmail;

    @Value("${mail.from-name:RESERVE}")
    private String fromName;

    @Value("${mail.resend-inbound.recipient:}")
    private String inboundAddress;

    @Transactional
    public void compose(long adminId, UUID requestId, ComposeMailRequest request, List<MultipartFile> uploads) {
        String email = EmailAddress.normalize(request.getToEmail());
        Consent consent = request.isMarketing() ? marketingRecipients.consent(email).orElseThrow(this::consentUnavailable) : null;
        String key = "compose:" + adminId + ":" + (requestId == null ? UUID.randomUUID() : requestId);
        sendAndSave(adminId, key, consent, email, request.getSubject(), request.getBody(),
                null, null, null, MailAttachment.validateUploads(uploads));
    }

    @Transactional
    public void sendInquiryReply(long adminId, long inquiryId, String email, String subject, String answer, boolean inbound, String messageId,
            List<MailAttachment> attachments) {
        sendAndSave(adminId, "inquiry:" + inquiryId, null, email, subject, answer,
                inquiryId, inbound ? inboundAddress : null, messageId, attachments);
    }

    private void sendAndSave(long adminId, String key, Consent consent, String email, String subject, String body,
                             Long inquiryId, String replyTo, String parentId, List<MailAttachment> attachments) {
        // 기존 일반 메일의 요청 키는 유지하고 광고는 같은 주소의 재할당·재인증까지 구분해요.
        var attempt = deliveries.begin(key, consent != null, () -> consent == null
                ? fingerprint(attachments, "false", email, subject, body, replyTo, parentId)
                : fingerprint(attachments, "compose-marketing-v2", Long.toString(consent.memberId()),
                        Long.toString(consent.historyId()), consent.addressVersion(), Boolean.toString(marketingRecipients.requiresEvidence()),
                        email, subject, body, replyTo, parentId));
        if (attempt.isEmpty()) return;
        resourceLimits.adminMail(adminId);
        AdminSentMail sent = saveSent(email, subject, body, attachments);
        String html = buildReplyHtml(body);
        String messageId = "<" + UUID.randomUUID() + "@" + fromEmail.substring(fromEmail.lastIndexOf('@') + 1) + ">";
        String references = archive.recordSent(sent, inquiryId, messageId, html);
        sendReplyEmail(email, subject, html, replyTo, parentId, messageId, references, attachments, attempt.get(), consent);

        log.info("Mail composed and saved: mailId={}", sent.getId());
    }

    private AdminSentMail saveSent(String email, String subject, String body, List<MailAttachment> attachments) {
        AdminSentMail sent = AdminSentMail.builder().toEmail(email).subject(subject).body(body).build();
        sentMailRepository.save(sent);
        mailPhotos.saveSentAttachments(sent.getId(), attachments);
        return sent;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public long archiveBulkDelivery(String email, String subject, String body, String html, String messageId,
                                    List<MailAttachment> attachments) {
        AdminSentMail sent = saveSent(email, subject, body, attachments);
        archive.recordSent(sent, null, messageId, html);
        return sent.getId();
    }

    public static String fingerprint(List<MailAttachment> attachments, String... fields) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (String value : fields) {
                fingerprintPart(digest, value == null ? new byte[0] : value.getBytes(StandardCharsets.UTF_8));
            }
            for (MailAttachment attachment : attachments) {
                fingerprintPart(digest, attachment.filename().getBytes(StandardCharsets.UTF_8));
                fingerprintPart(digest, attachment.contentType().getBytes(StandardCharsets.UTF_8));
                fingerprintPart(digest, attachment.bytes());
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required", impossible);
        }
    }

    private static void fingerprintPart(MessageDigest digest, byte[] bytes) {
        digest.update(ByteBuffer.allocate(Integer.BYTES).putInt(bytes.length).array());
        digest.update(bytes);
    }

    private ResponseStatusException consentUnavailable() {
        log.warn("Marketing mail blocked - consent unavailable");
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "광고 수신 동의를 확인할 수 없는 주소예요.");
    }

    public Page<AdminSentMailResponse> getSentMailList(int page, int size, String search) {
        Pageable pageable = PageRequests.bounded(page, size);
        String pattern = MailSearch.pattern(search);
        Page<AdminSentMail> mails = pattern == null
                ? sentMailRepository.findByDeletedAtIsNullOrderBySentAtDesc(pageable)
                : sentMailRepository.searchForAdmin(pattern, pageable);

        return mails.map(AdminSentMailResponse::from);
    }

    public Page<AdminSentMailSummary> getSentMailSummaries(int page, int size, String search) {
        var pageable = MailSearch.summaryPage(page, size);
        String pattern = MailSearch.pattern(search);
        return pattern == null ? sentMailRepository.findAdminSummaries(pageable)
                : sentMailRepository.searchAdminSummaries(pattern, pageable);
    }


    /** 휴지통에서 복구할 수 있도록 목록에서만 숨기며 보존 기간 뒤 정리한다. */
    @Transactional
    public void moveToTrash(Long mailId) {
        // 엔티티 로드·softDelete·감사 로그 기록이 한 곳에 묶여 있다.
        // 여기서 다시 구현하면 감사 로그를 빠뜨리기 쉬워 그대로 위임한다.
        auditLogService.softDeleteSentMail(mailId);
    }

    public List<Long> getPhotoIds(Long mailId) {
        requireVisibleMail(mailId);
        return mailPhotos.sentIds(mailId);
    }

    public ResponseEntity<byte[]> getPhoto(Long mailId, Long photoId) {
        requireVisibleMail(mailId);
        return mailPhotos.sentPhoto(mailId, photoId);
    }

    private void requireVisibleMail(Long mailId) {
        sentMailRepository.findById(mailId).filter(mail -> !mail.isDeleted()).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "메일을 찾을 수 없어요."));
    }

    private void sendReplyEmail(String toEmail, String subject, String html, String replyTo, String parentId,
            String messageId, String references, List<MailAttachment> attachments, AdminMailDeliveryLedger.Attempt attempt,
            Consent consent) {
        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, true, "UTF-8");
            helper.setFrom(fromEmail, fromName);
            helper.setTo(toEmail);
            helper.setSubject(subject);
            if (replyTo != null && !replyTo.isBlank()) helper.setReplyTo(replyTo);
            message.setHeader("Message-ID", messageId);
            if (parentId != null) message.setHeader("In-Reply-To", parentId);
            if (references != null) message.setHeader("References", references);
            helper.setText(html, true);
            for (MailAttachment attachment : attachments) {
                helper.addAttachment(attachment.filename(), new ByteArrayResource(attachment.bytes()), attachment.contentType());
            }
            if (consent != null && !marketingRecipients.stillAllows(toEmail, consent)) throw consentUnavailable();
            attempt.enterTransport();
            mailSender.send(message);
        } catch (MessagingException | UnsupportedEncodingException | MailException e) {
            log.error("Mail send failed: errorType={}", e.getClass().getSimpleName());
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "메일 발송 중 오류가 발생했어요.");
        }
    }

    public String buildReplyHtml(String body) {
        // 개행 → <br> 변환
        String htmlBody = body.replace("&", "&amp;")
                              .replace("<", "&lt;")
                              .replace(">", "&gt;")
                              .replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>");

        return "<!DOCTYPE html><html><head><meta charset=\"UTF-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head>"
            + "<body style=\"margin:0;padding:0;font-family:" + FONT_FAMILY + ";background:#f9fafb;\">"
            + "<div style=\"width:100%;background:#f9fafb;padding:40px 0;\">"
            + "  <div style=\"max-width:500px;margin:0 auto;background:#fff;border-radius:24px;padding:48px 32px;box-shadow:0 4px 12px rgba(0,0,0,0.05);\">"
            + "    <div style=\"margin-bottom:24px;\">"
            + "      <span style=\"font-size:20px;font-weight:800;color:#3182f6;\">RESERVE</span>"
            + "    </div>"
            + "    <p style=\"font-family:" + FONT_FAMILY + ";font-size:15px;font-weight:500;color:#191f28;line-height:1.8;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere;\">" + htmlBody + "</p>"
            + "    <div style=\"font-size:13px;color:#b0b8c1;border-top:1px solid #f2f4f6;padding-top:20px;margin-top:32px;\">"
            + "      © " + ServiceTime.today().getYear() + " RESERVE. All rights reserved."
            + "    </div>"
            + "  </div>"
            + "</div></body></html>";
    }
}
