package kr.it.reserve.assistant;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PublicQuestionScopeTest {
    @Test
    void separatesQuestionsJoinedByAConjunctionOrComma() {
        assertThat(PublicQuestionScope.requestsBoth("서류는 누가 확인하고, 비용은 얼마예요?",
                "서류는 누가 확인하고", "비용은 얼마예요?")).isTrue();
        assertThat(PublicQuestionScope.requestsBoth("내역을 어디서 확인하는지, 또 등본 비용이 얼마인지 궁금해요.",
                "내역을 어디서 확인하는지", "등본 비용이 얼마인지")).isTrue();
        assertThat(PublicQuestionScope.requestsBoth("내역을 어디서 받는지 이미 알고, 비용은 얼마예요?",
                "내역을 어디서 받는지 이미 알고", "비용은 얼마예요?")).isFalse();
        assertThat(PublicQuestionScope.requestsBoth("어느 화면을 열어야 하고, 비용은 얼마인지 알고 싶어요.",
                "어느 화면을 열어야 하고", "비용은 얼마인지")).isTrue();
        assertThat(PublicQuestionScope.requestsBoth("내역은 어디서 보나요? 늦을까 걱정되고, 비용이 얼마인지도 알고 싶어요.",
                "내역은 어디서 보나요? 늦을까 걱정되고", "비용이 얼마인지")).isTrue();
    }
}
