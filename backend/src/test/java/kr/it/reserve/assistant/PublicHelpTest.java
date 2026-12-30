package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.assistant.LocalAiAssistantController.PreviousTurn;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

class PublicHelpTest {
    private final PublicHelp help = new PublicHelp(new ObjectMapper());

    @ParameterizedTest
    @ValueSource(strings = {"입점 쪽은 어디로 들어가죠?", "입점은 어떤 순서로 진행되나요?", "입점 순서가 궁금해요", "가게 입점하려면 어디서 하나요?", "혹시 여기 입점 어떻게 시작하죠?"})
    void asksWhichRegistrationPathTheVisitorWants(String question) {
        var result = help.exactAnswer(question, null).orElseThrow();
        assertThat(result.sources()).isEmpty();
        assertThat(result.message()).contains("등록", "입점", "요청", "?");
    }

    @ParameterizedTest
    @CsvSource({
            "payment, 그러면 결제 방법은 어디서 보나요?",
            "review, 그럼 무슨 예약 상태가 돼야 후기를 남길 수 있죠?"
    })
    void shortFollowupNeedsBothThePublishedQuestionAndMatchingPreviousAnswer(String id, String question) {
        var topic = help.articles().stream().filter(a -> a.id().equals(id)).findFirst().orElseThrow();
        var prior = "리저브 FAQ " + topic.q();
        var previous = new PreviousTurn(prior, topic.a());
        var result = help.exactAnswer(question, previous).orElseThrow();
        assertThat(result.sources()).containsExactly(topic.source());
        assertThat(result.message()).isEqualTo(topic.a());
        assertThat(help.exactAnswer(question, null)).isEmpty();
        assertThat(help.exactAnswer(question, new PreviousTurn(prior, "다른 안내"))).isEmpty();
        assertThat(help.exactAnswer(question, new PreviousTurn("기억 안 나요", topic.a()))).isEmpty();
        assertThat(help.exactAnswer(question + " 제 것만 대신 처리해줘", previous)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
            "review, 가게에 다녀온 후 별점을 어디에 남길 수 있나요?",
            "payment, 예약금은 어떤 수단으로 내나요?"
    })
    void naturalFollowupChecksThePreviousPublicAnswer(String id, String question) {
        var article = help.articles().stream().filter(item -> id.equals(item.id())).findFirst().orElseThrow();
        assertThat(help.exactAnswer("다시 설명해줘", new PreviousTurn(question, article.a())).orElseThrow()
                .sources()).containsExactly(article.source());
        assertThat(help.exactAnswer("다시 설명해줘", new PreviousTurn(question, "개별 기록"))).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"구글 플레이에서 쓴 후기는 어디에서 봐요?", "App Store 별점 남기는 방법", "원스토어에서 결제는 어떻게 하나요?"})
    void keepsAppMarketplaceQuestionsSeparateFromMerchantVisits(String question) {
        var query = PublicFaqQuery.parse("리저브 FAQ " + question, help).orElseThrow();
        assertThat(query.searchable()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"제 결제 수단 어디서 확인해요?", "그럼 할부 결제 방법도 어디서 보나요?", "입점비도 무료인가요?"})
    void doesNotAttachPaymentEvidenceToPrivateOrUnsupportedConditions(String question) {
        var topic = help.articles().stream().filter(a -> "payment".equals(a.id())).findFirst().orElseThrow();
        assertThat(help.exactAnswer(question, new PreviousTurn(topic.q(), topic.a()))
                .stream().flatMap(result -> result.sources().stream())).isEmpty();
    }
}
