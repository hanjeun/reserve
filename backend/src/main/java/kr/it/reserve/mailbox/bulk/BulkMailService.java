package kr.it.reserve.mailbox.bulk;

import kr.it.reserve.file.service.MailAttachment;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.mailbox.service.AdminMailService;
import kr.it.reserve.member.repository.MemberRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

import java.time.Clock;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.Collectors;

public final class BulkMailService {
    private final BulkMailStore store;
    private final AdminMailService mail;
    private final MemberRepository members;
    private final RateLimiter rates;
    private final String from;
    private final boolean local;
    private final Clock clock;

    BulkMailService(BulkMailStore store, AdminMailService mail, MemberRepository members, RateLimiter rates,
                    String from, boolean local, Clock clock) {
        this.store = store;
        this.mail = mail;
        this.members = members;
        this.rates = rates;
        this.from = from;
        this.local = local;
        this.clock = clock;
    }

    public BulkMailReceipt submit(long admin, UUID requestId, BulkMailRequest request, List<MultipartFile> uploads) {
        List<String> to = request.recipients().stream().map(s -> s.toLowerCase(Locale.ROOT)).toList();
        if (to.stream().distinct().count() != to.size()) {
            throw new BusinessException("중복된 받는 사람을 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        if (local && to.stream().anyMatch(s -> !s.endsWith(".test"))) {
            throw new BusinessException("로컬 일괄 발송은 .test 주소만 사용할 수 있어요.", HttpStatus.BAD_REQUEST);
        }
        List<MailAttachment> files = MailAttachment.validateUploads(uploads);
        String hash = AdminMailService.fingerprint(files, Boolean.toString(request.requiresConsent()),
                String.join(",", to), request.subject(), request.body());
        var existing = store.previous(admin, requestId, hash, local);
        if (existing.isPresent()) return existing.get();
        if (!rates.tryConsume("admin:" + admin, RateLimiter.Policy.ADMIN_MAIL_BATCH)) {
            throw new BusinessException("일괄 발송 요청이 많아요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
        if (request.requiresConsent()) {
            var allowed = members.findConsentingMailAddresses(to).stream()
                    .map(value -> value.toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
            if (!allowed.containsAll(to)) {
                throw new BusinessException("광고 수신 동의를 확인할 수 없는 주소가 있어요.", HttpStatus.BAD_REQUEST);
            }
        }
        var payload = new BulkMailPayload(from, request.subject(), request.body(), mail.buildReplyHtml(request.body()),
                request.requiresConsent(), files);
        try {
            return store.insert(admin, requestId, hash, local, to, payload, clock.millis());
        } catch (DuplicateKeyException concurrent) {
            // 같은 키로 동시에 요청한 쪽은 먼저 커밋한 작업의 접수증을 받아요.
            return store.previous(admin, requestId, hash, local).orElseThrow(() -> concurrent);
        }
    }

    public BulkMailReceipt status(long adminId, UUID batchId) {
        return store.status(adminId, batchId.toString());
    }
}
