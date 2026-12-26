package kr.it.reserve.inquiry.service;

import kr.it.reserve.global.error.InquiryException;
import kr.it.reserve.inquiry.entity.Inquiry;
import kr.it.reserve.inquiry.entity.SupportMailMessage;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.inquiry.repository.SupportMailMessageRepository;
import kr.it.reserve.inquiry.repository.SupportMailMessageRepository.Link;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import kr.it.reserve.mailbox.service.AdminMailArchive;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Transactional(propagation = Propagation.MANDATORY)
public class SupportMailArchive implements AdminMailArchive {
    private final SupportMailMessageRepository messages;
    private final InquiryRepository inquiries;

    private record Parent(String threadKey, String references) {
        static Parent standalone() {
            return new Parent(UUID.randomUUID().toString(), null);
        }

        static Parent of(Link link) {
            return new Parent(link.getThreadKey(), MailThreadHeaders.references(link.getReferencesHeader(), link.getMessageId()));
        }
    }

    public void recordInbound(Inquiry inquiry, String html, List<String> references) {
        Parent parent = matchParent(inquiry, references);
        messages.save(new SupportMailMessage(inquiry, null, parent.threadKey(), inquiry.getInboundMessageId(),
                parent.references(), html));
    }

    @Override
    public String recordSent(AdminSentMail sentMail, Long inquiryId, String messageId, String html) {
        Parent parent = inquiryId == null ? Parent.standalone() : inquiryParent(inquiryId);
        messages.saveAndFlush(new SupportMailMessage(null, sentMail, parent.threadKey(), messageId,
                parent.references(), html));
        return parent.references();
    }

    // 같은 제목과 주소만으로는 대화를 섞지 않는다. 뚜렷한 부모가 없는 경우에도 본문은 보관한다.
    private Parent matchParent(Inquiry inquiry, List<String> ids) {
        if (ids.isEmpty()) return Parent.standalone();
        String sender = inquiry.getGuestEmail();
        var candidates = messages.findLinks(sender, ids, PageRequest.of(0, MailThreadHeaders.MAX_IDS + 1));
        if (candidates.size() > MailThreadHeaders.MAX_IDS) return Parent.standalone();
        Link parent = null;
        for (var candidate : candidates) {
            if (!sender.equalsIgnoreCase(candidate.getPeer()) || !ids.contains(candidate.getMessageId())) continue;
            if (parent != null && !parent.getThreadKey().equals(candidate.getThreadKey())) return Parent.standalone();
            if (parent == null || ids.indexOf(candidate.getMessageId()) > ids.indexOf(parent.getMessageId())) parent = candidate;
        }
        if (parent != null) return Parent.of(parent);
        var old = messages.findLegacyParents(sender, ids, inquiry.getId(), PageRequest.of(0, 2));
        if (old.size() == 1 && sender.equalsIgnoreCase(old.getFirst().getGuestEmail())
                && ids.contains(old.getFirst().getInboundMessageId())) return inquiryParent(old.getFirst().getId());
        return Parent.standalone();
    }

    private Parent inquiryParent(Long inquiryId) {
        Inquiry original = inquiries.findByIdForUpdate(inquiryId).filter(i -> !i.isDeleted()).orElseThrow(
                () -> new InquiryException("문의를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        return messages.findByInquiryId(inquiryId).map(Parent::of).orElseGet(() -> {
            String key = UUID.randomUUID().toString();
            String id = MailThreadHeaders.validId(original.getInboundMessageId());
            messages.save(new SupportMailMessage(original, null, key, id, null, null));
            return new Parent(key, id);
        });
    }
}
