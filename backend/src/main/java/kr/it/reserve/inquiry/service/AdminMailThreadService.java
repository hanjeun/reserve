package kr.it.reserve.inquiry.service;

import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.file.service.SupportMailPhotos;
import kr.it.reserve.global.error.InquiryException;
import kr.it.reserve.inquiry.dto.AdminMailThread;
import kr.it.reserve.inquiry.dto.AdminMailThread.Message;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.entity.SupportMailMessage;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.inquiry.repository.SupportMailMessageRepository;
import kr.it.reserve.inquiry.repository.SupportMailMessageRepository.Position;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.mailbox.service.AdminMailService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Service
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
public class AdminMailThreadService {
    // 2MB까지 들어오는 원문은 목록에 실어 보내지 않고 상세에서 나누어 읽는다.
    private static final int PAGE_SIZE = 6;
    private final SupportMailMessageRepository messages;
    private final InquiryRepository inquiries;
    private final AdminSentMailRepository sentMails;
    private final AdminMailService mail;
    private final SupportMailPhotos attachments;
    private final Optional<ResendInboundService> inbound;

    @Transactional(readOnly = true)
    public AdminMailThread thread(boolean received, long id, int page, boolean focus, Long before, Long after) {
        if (page < 0 || page > Integer.MAX_VALUE / PAGE_SIZE || (focus && page != 0)
                || (before != null && (!focus || before <= 0 || after != null))
                || (after != null && (!focus || after <= 0))) {
            throw new InquiryException("페이지 번호를 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        Optional<Position> source;
        SupportMailMessage legacy;
        if (received) {
            Inquiry item = inquiries.findById(id).filter(i -> !i.isDeleted()).orElseThrow(AdminMailThreadService::missing);
            source = messages.findByInquiryId(id);
            legacy = new SupportMailMessage(item, null, null, MailThreadHeaders.validId(item.getInboundMessageId()), null, null);
        } else {
            AdminSentMail item = sentMails.findById(id).filter(s -> !s.isDeleted()).orElseThrow(AdminMailThreadService::missing);
            source = messages.findBySentMailId(id);
            legacy = new SupportMailMessage(null, item, null, null, null, null);
        }
        if (source.isEmpty()) {
            if (before != null || after != null) throw missing();
            return page == 0 ? detail(List.of(legacy), false) : new AdminMailThread(List.of(), false);
        }
        if (focus) return focused(source.get(), before, after);
        var slice = messages.visible(source.get().getThreadKey(), PageRequest.of(page, PAGE_SIZE));
        return detail(slice.getContent().reversed(), slice.hasNext());
    }

    private AdminMailThread focused(Position selected, Long before, Long after) {
        String thread = selected.getThreadKey();
        Long cursor = before != null ? before : after;
        Position anchor = cursor == null ? selected
                : messages.findByThreadKeyAndId(thread, cursor).orElseThrow(AdminMailThreadService::missing);
        var limit = PageRequest.of(0, PAGE_SIZE + 1);
        // 순서와 경계는 가벼운 ID로 정하고, 선택한 대화에서 이번에 표시할 본문만 읽어요.
        List<Long> older = after == null
                ? messages.olderIds(thread, anchor.getEventAt(), anchor.getId(), limit) : List.of();
        List<Long> newer = before == null
                ? messages.newerIds(thread, anchor.getEventAt(), anchor.getId(), limit) : List.of();
        int available = cursor == null ? PAGE_SIZE - 1 : PAGE_SIZE;
        // 바로 앞 메일이 있으면 답장의 맥락과 방향을 함께 표시해요.
        int right = Math.min(newer.size(), older.isEmpty() ? available : available - 1);
        int left = Math.min(older.size(), available - right);
        List<Long> ids = new ArrayList<>(PAGE_SIZE);
        ids.addAll(older.subList(0, left).reversed());
        if (cursor == null) ids.add(selected.getId());
        ids.addAll(newer.subList(0, right));
        if (ids.isEmpty()) return new AdminMailThread(List.of(), false);

        boolean hasOlder = after != null || older.size() > left;
        boolean hasNewer = before != null || newer.size() > right;
        var page = detail(messages.matching(thread, ids), hasOlder);
        return new AdminMailThread(page.messages(), hasOlder, hasOlder ? ids.getFirst() : null,
                hasNewer ? ids.getLast() : null);
    }

    private AdminMailThread detail(List<SupportMailMessage> rows, boolean hasMore) {
        var receivedFiles = files(true, rows.stream().filter(m -> m.getInquiry() != null)
                .map(m -> m.getInquiry().getId()).toList());
        var sentFiles = files(false, rows.stream().filter(m -> m.getSentMail() != null)
                .map(m -> m.getSentMail().getId()).toList());
        List<Message> items = new ArrayList<>();
        for (SupportMailMessage row : rows) {
            Inquiry inquiry = row.getInquiry();
            if (inquiry == null) {
                AdminSentMail sent = row.getSentMail();
                items.add(new Message(sent.getId(), false, sent.getSubject(), sent.getToEmail(), sent.getSentAt(),
                        sent.getBody(), row.getHtml() == null ? mail.buildReplyHtml(sent.getBody()) : row.getHtml(),
                        null, null, false, false, sentFiles.getOrDefault(sent.getId(), List.of()),
                        row.getMessageId(), row.getReferencesHeader(), row.getHtml() == null, false));
                continue;
            }
            String email = inquiry.getMember() == null ? inquiry.getGuestEmail() : inquiry.getMember().getEmail();
            // 대화 조회 중에는 공급자에 요청하지 않는다. 실제 원문 제공 여부는 클릭할 때 확인한다.
            boolean canRequest = inbound.isPresent() && ResendInboundService.hasOriginalId(inquiry);
            items.add(new Message(inquiry.getId(), true, inquiry.getTitle(), email, inquiry.getCreatedAt(),
                    inquiry.getContent(), row.getHtml(), inquiry.getStatus().name(), inquiry.replySubject(),
                    inquiry.isInboundEmail(), canRequest,
                    receivedFiles.getOrDefault(inquiry.getId(), List.of()),
                    row.getMessageId(), row.getReferencesHeader(), false, canRequest));
            // 기존 문의에만 남은 답변은 한 번만 표시한다. 분리 저장 후 휴지통으로 옮긴 발신 내역은 되살리지 않는다.
            if (row.isLegacyAnswer() && inquiry.getAnswer() != null) {
                items.add(new Message(null, false, inquiry.replySubject(), email,
                        inquiry.getAnsweredAt() == null ? inquiry.getCreatedAt() : inquiry.getAnsweredAt(),
                        inquiry.getAnswer(), inquiry.isInboundEmail() ? mail.buildReplyHtml(inquiry.getAnswer()) : null,
                        null, null, false, false, List.of(), null, null, inquiry.isInboundEmail(), false));
            }
        }
        items.sort(Comparator.comparing(Message::at));
        return new AdminMailThread(items, hasMore);
    }

    private Map<Long, List<MailAttachmentInfo>> files(boolean received, List<Long> ids) {
        return ids.isEmpty() ? Map.of() : attachments.listByMessageIds(received, ids);
    }

    public AdminMailThread.Original original(long id) {
        var source = inbound.orElseThrow(ResendInboundService::originalUnavailable).original(id);
        String html = ResendInboundService.html(source);
        var saved = attachments.listAttachments(true, id);
        var files = ResendReceivedMailClient.resolveAttachments(source.path("attachments"), saved);
        if (html == null && files.unstored().isEmpty() && files.storedContentIds().isEmpty()) {
            throw ResendInboundService.originalUnavailable();
        }
        return new AdminMailThread.Original(html, files.unstored(), files.storedContentIds());
    }

    public AdminMailThread.Raw raw(long id) {
        return new AdminMailThread.Raw(inbound.orElseThrow(ResendInboundService::originalUnavailable).raw(id));
    }

    private static InquiryException missing() {
        return new InquiryException("메일을 찾을 수 없어요.", HttpStatus.NOT_FOUND);
    }
}
