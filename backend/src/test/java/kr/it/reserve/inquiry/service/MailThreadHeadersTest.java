package kr.it.reserve.inquiry.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

class MailThreadHeadersTest {
    @Test
    void onlyUsesMessageIdsAndKeepsTheDirectParentLast() {
        var headers = new ObjectMapper().createObjectNode()
                .put("rEfErEnCeS", "comment <first@example.test>\r\n <second@example.test>")
                .put("IN-REPLY-TO", "<second@example.test>");
        assertThat(MailThreadHeaders.parents(headers)).containsExactly("<first@example.test>", "<second@example.test>");
        assertThat(MailThreadHeaders.validId("<id@example.test>\r\nX-Untrusted: value")).isNull();
        assertThat(MailThreadHeaders.validId("<id@many@example.test>")).isNull();
        assertThat(MailThreadHeaders.validId("<bad value@example.test>")).isNull();
        assertThat(MailThreadHeaders.references("<known@example.test>\r\nX-Untrusted: value", "<new@example.test>"))
                .isEqualTo("<known@example.test> <new@example.test>");
    }

    @Test
    void boundedReferencesKeepTheFirstAndMostRecentIds() {
        String history = IntStream.range(0, 50).mapToObj(i -> "<" + i + "x".repeat(130) + "@example.test>")
                .collect(Collectors.joining(" "));
        String header = MailThreadHeaders.references(history, "<latest@example.test>");
        assertThat(header).startsWith("<0").endsWith("<latest@example.test>").hasSizeLessThanOrEqualTo(900);
        assertThat(MailThreadHeaders.parents(new ObjectMapper().createObjectNode().put("references", history)))
                .hasSize(MailThreadHeaders.MAX_IDS);
    }
}
