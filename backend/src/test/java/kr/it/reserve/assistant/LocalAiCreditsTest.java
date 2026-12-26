package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

class LocalAiCreditsTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void usesReportedTokensWithoutCountingReasoningOrCacheTwice() throws Exception {
        var usage = json.readTree("""
                {"input_tokens":1000,"input_tokens_details":{"cached_tokens":700,"cache_write_tokens":100},
                 "output_tokens":100,"output_tokens_details":{"reasoning_tokens":42}}
                """);
        assertThat(LocalAiCredits.units(OpenAiStoreSearch.TERRA_MODEL, usage)).isEqualTo(860000);
        assertThat(LocalAiCredits.units(OpenAiStoreSearch.MODEL, usage)).isEqualTo(89500);
    }

    @Test
    void rejectsMissingInconsistentOrUnpricedUsage() throws Exception {
        var usage = json.readTree("""
                {"input_tokens":800,"input_tokens_details":{"cached_tokens":700,"cache_write_tokens":101},"output_tokens":12}
                """);
        assertThatThrownBy(() -> LocalAiCredits.units(OpenAiStoreSearch.MODEL, usage)).isInstanceOf(LocalAiFailure.class);
        assertThatThrownBy(() -> LocalAiCredits.units(OpenAiStoreSearch.MODEL, json.createObjectNode())).isInstanceOf(LocalAiFailure.class);
        var zero = json.readTree("""
                {"input_tokens":0,"input_tokens_details":{"cached_tokens":0,"cache_write_tokens":0},"output_tokens":0}
                """);
        assertThatThrownBy(() -> LocalAiCredits.units("other", zero)).isInstanceOf(LocalAiFailure.class);
    }
}
