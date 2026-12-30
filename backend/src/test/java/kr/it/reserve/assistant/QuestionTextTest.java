package kr.it.reserve.assistant;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class QuestionTextTest {
    @Test
    void checksWordOrderWithoutTreatingRepeatedWordsAsDifferentSteps() {
        var approval = QuestionText.ordered("승인|허락", "대신|바로", "확정");
        assertThat(approval.test("허락받고대신바로확정해줘")).isTrue();
        assertThat(approval.test("바로확정하고승인")).isFalse();
        assertThat(approval.test("승인확정승인")).isFalse();
        assertThat(QuestionText.ordered("예약", "약속").test("예약속")).isFalse();
    }

    @Test
    void keepsCompoundRequestsOutOfSingleGuideAnswers() {
        assertThat(PublicFaqQuery.guideQuestion("예약과 웨이팅 모두 어디서 확인하나요?")).isFalse();
        assertThat(PublicFaqQuery.guideQuestion("예약하고 다음에 어디서 확인하나요?")).isTrue();
        assertThat(PublicFaqQuery.guideQuestion("예약은 어디서? 결제는 언제?")).isFalse();
    }

    @Test
    void stripsOnlyTerminalPunctuationAllowedByTheCurrentIntent() {
        assertThat(QuestionText.trimEnd("서울! 카페~?!", ".?!。！？~～")).isEqualTo("서울! 카페");
        assertThat(QuestionText.trimEnd("서울! 카페~?!", ".?!。！？")).isEqualTo("서울! 카페~");
        assertThat(QuestionText.trimEnd("？！", ".?!。！？")).isEmpty();
    }
}
