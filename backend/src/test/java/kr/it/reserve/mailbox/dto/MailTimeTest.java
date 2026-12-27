package kr.it.reserve.mailbox.dto;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import kr.it.reserve.inquiry.dto.AdminMailThread;
import kr.it.reserve.inquiry.dto.InquirySummary;
import kr.it.reserve.inquiry.entity.Inquiry;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MailTimeTest {
    @Test
    void keepsLocalFieldsAndExposesTheSameInstantInInboxSentAndThread() {
        var instant = Instant.parse("2026-12-24T05:37:42.250460Z");
        var local = LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
        var inbox = new InquirySummary(1L, Inquiry.InquiryCategory.ETC, "문의", "내용",
                Inquiry.InquiryStatus.PENDING, true, false, 2L, "이름", null, local, null);
        var sent = new AdminSentMailSummary(2L, "test@example.test", "답변", "안내", local);
        var message = new AdminMailThread.Message(1L, true, "문의", null, local, "내용",
                null, "PENDING", null, true, false, List.of(), null, null, false, false);
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        for (var item : List.of(inbox, sent, message)) {
            assertThat(Instant.parse(mapper.valueToTree(item).get("mailInstant").asText())).isEqualTo(instant);
        }
        assertThat(mapper.valueToTree(inbox).hasNonNull("createdAt")).isTrue();
        assertThat(mapper.valueToTree(sent).hasNonNull("sentAt")).isTrue();
        assertThat(mapper.valueToTree(message).hasNonNull("at")).isTrue();
        assertThat(MailTime.instant(null)).isNull();
    }
}
