package kr.it.reserve.assistant;

import kr.it.reserve.chat.dto.ReplyDraftResponse;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Action;
import kr.it.reserve.chat.dto.ReplyDraftResponse.NextStep;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Topic;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class SupportReplyDraftsTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final SimpleMeterRegistry metrics = new SimpleMeterRegistry();
    private final SupportReplyDrafts drafts = new SupportReplyDrafts(mapper, metrics);

    @Test
    void usesThePublishedRefundWordingAndLatestMessageId() {
        var exactRefund = new PublicHelp(mapper).exactArticle("예약 취소는 가능한가요?").orElseThrow();
        var draft = drafts.fromChat(List.of(customer(1L, "예약은 어떻게 하나요?"),
                customer(2L, "환불 기준을 알려주세요.")));

        assertThat(draft).isEqualTo(new ReplyDraftResponse(exactRefund.a(), exactRefund.q(), PublicHelp.SOURCE, 2L));
        assertThat(metrics.get("reserve.support.draft.duration").tags("channel", "chat", "outcome", "draft").timer().count())
                .isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"제 예약 취소 조건과 환불 상태 알려주세요.", "결제 오류는 어떻게 처리되나요?",
            "예약 방법과 환불 조건을 알려주세요.", "어떻게 주차하나요?", "환불해 주세요."})
    void individualOrUnclearRequestsStayInManualReview(String content) {
        var draft = drafts.fromChat(List.of(customer(2L, content)));
        assertThat(draft.answer()).isNull();
        assertThat(draft.sourceUrl()).isNull();
        assertThat(draft.messageId()).isEqualTo(2L);
        assertThat(draft.nextStep().action()).isEqualTo(Action.STAFF_REVIEW);
    }

    @Test
    void onlyDraftsPoliciesWithEvidenceForTheRequestedDetails() {
        for (String question : List.of("예약 취소 위약금 기준이 어떻게 되나요?", "후기 수정 방법은 어떻게 되나요?",
                "사업자 인증 서류를 첨부하는 절차", "결제 영수증 발급 방법을 알려주세요.")) {
            assertThat(drafts.fromChat(List.of(customer(2L, question))).answer()).as(question).isNull();
            assertThat(drafts.fromInquiry(question, null, true, 22L, false).answer()).as(question).isNull();
        }
        var answer = drafts.fromInquiry("처음 방문할 매장의 자리를 미리 잡는 절차", null, true, 22L, false);
        assertThat(answer.answer()).isEqualTo(new PublicHelp(mapper).exactArticle("예약은 어떻게 하나요?").orElseThrow().a());
    }

    @Test
    void sendsPaymentDisputesToReviewEvenIfTheyMentionPublishedInstructions() {
        var result = drafts.fromChat(List.of(customer(2L, "예약 취소 방법 말고 결제가 두 번 빠졌어요.")));
        assertThat(result.nextStep()).isEqualTo(new NextStep(Topic.BILLING, Action.STAFF_REVIEW));
        assertThat(result.answer()).isNull();
        assertThat(result.sourceUrl()).isNull();
    }

    @Test
    void distinguishesLookupAndClarificationUsingTheRequesterRelationship() {
        var own = "제 다음 예약 확정 상태를 조회해 주세요.";
        var chat = drafts.fromChat(List.of(customer(3L, own)));
        assertThat(chat.nextStep()).isEqualTo(new NextStep(Topic.RESERVATION, Action.OWN_LOOKUP));
        assertThat(chat.answer()).isNull();

        var guest = drafts.fromInquiry(own, "RESERVATION", true, null, false);
        assertThat(guest.nextStep()).isEqualTo(new NextStep(Topic.RESERVATION, Action.CLARIFY));
        var email = drafts.fromInquiry(own, "RESERVATION", true, 77L, true);
        assertThat(email.nextStep()).isEqualTo(new NextStep(Topic.RESERVATION, Action.CLARIFY));

        var foreign = drafts.fromChat(List.of(customer(4L, "동료 예약의 현재 상태를 확인해 주세요.")));
        assertThat(foreign.nextStep()).isEqualTo(new NextStep(Topic.RESERVATION, Action.DECLINE_LOOKUP));
        assertThat(foreign.sourceUrl()).isNull();
    }

    @Test
    void identifiesRegistrationSeparatelyAndAsksWhenTheInquiryLacksDetails() {
        var registration = drafts.fromChat(List.of(customer(3L, "사업자 번호 입력 화면에서 문제가 생겼어요.")));
        assertThat(registration.nextStep()).isEqualTo(new NextStep(Topic.REGISTRATION, Action.STAFF_REVIEW));

        var shortInquiry = drafts.fromInquiry("문의요", "AD", true, null, false);
        assertThat(shortInquiry.nextStep()).isEqualTo(new NextStep(Topic.ADVERTISING, Action.CLARIFY));
    }

    @Test
    void skipsUnavailableMessagesAndDoesNotReopenAnAnsweredQuestion() {
        var question = customer(1L, "예약은 어떻게 하나요?");
        for (var latest : List.of(
                ChatMessageResponse.builder().id(2L).senderRole("ADMIN").content("안내했어요.").build(),
                ChatMessageResponse.builder().id(2L).senderRole("MEMBER").retracted(true).build(),
                ChatMessageResponse.builder().id(2L).senderRole("MEMBER").expired(true).build(),
                ChatMessageResponse.builder().id(2L).senderRole("MEMBER").hidden(true).build())) {
            assertThat(drafts.fromChat(List.of(question, latest)).answer()).isNull();
        }
    }

    @Test
    void draftsOnlyForPendingMail() {
        var booking = new PublicHelp(mapper).exactArticle("예약은 어떻게 하나요?").orElseThrow();
        assertThat(drafts.fromInquiry(booking.q(), null, true, null, false).answer())
                .isEqualTo(booking.a());
        assertThat(drafts.fromInquiry(booking.q(), null, false, null, false).answer())
                .isNull();
        assertThat(metrics.get("reserve.support.draft.duration").tags("channel", "mail", "outcome", "needs_review").timer().count())
                .isEqualTo(1);
    }

    private static ChatMessageResponse customer(Long id, String content) {
        return ChatMessageResponse.builder().id(id).senderRole("MEMBER").content(content).build();
    }
}
