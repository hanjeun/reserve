package kr.it.reserve.mailbox.service;

import kr.it.reserve.mailbox.entity.AdminSentMail;

/** 발송 내역과 원문을 같은 트랜잭션으로 기록하고 SMTP에 전달할 References를 돌려준다. */
public interface AdminMailArchive {
    String recordSent(AdminSentMail sentMail, Long inquiryId, String messageId, String html);
}
