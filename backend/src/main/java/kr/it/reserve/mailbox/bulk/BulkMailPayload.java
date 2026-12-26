package kr.it.reserve.mailbox.bulk;

import kr.it.reserve.file.service.MailAttachment;

import java.util.List;

// 재시도가 릴리스 경계를 넘어도 같은 발신자·본문·첨부를 사용해요.
record BulkMailPayload(String from, String subject, String body, String html,
                       boolean marketing, List<MailAttachment> attachments) {}
