package kr.it.reserve.assistant;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;

import java.util.Map;
import java.util.Optional;
import java.util.function.Function;

/** 로컬 공개 FAQ 조회 전용이에요. 회원 도구나 외부 모델의 도구 목록에 등록하지 않아요. */
final class LocalFaqTool implements ToolCallback {
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY, DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final ToolDefinition DEFINITION = ToolDefinition.builder().name("search_public_faq")
            .description("발행한 RESERVE FAQ에서 근거가 확인된 문서 ID만 찾아요.")
            .inputSchema("""
                    {"type":"object","properties":{"question":{"type":"string","minLength":1,"maxLength":160}},
                     "required":["question"],"additionalProperties":false}
                    """).build();
    private final PublicHelp help;
    private final Function<PublicFaqQuery, Optional<PublicHelp.Article>> search;

    LocalFaqTool(PublicHelp help, Function<PublicFaqQuery, Optional<PublicHelp.Article>> search) {
        this.help = help;
        this.search = search;
    }

    @Override public ToolDefinition getToolDefinition() { return DEFINITION; }

    @Override
    public String call(String input) {
        var text = field(input, "question");
        if (text.isBlank() || text.length() > 160) throw new IllegalArgumentException("Invalid FAQ question");
        var query = PublicFaqQuery.parse("RESERVE FAQ: " + text, help).orElseThrow();
        var confirmed = expected(query);
        if (confirmed.isEmpty()) return "{}";
        var answer = query.direct() != null ? Optional.of(query.direct()) : search.apply(query);
        return answer.filter(confirmed.get()::equals).map(article -> json("articleId", article.id())).orElse("{}");
    }

    Optional<PublicHelp.Article> find(PublicFaqQuery query) {
        if (!query.searchable()) return Optional.empty();
        return resolve(query, call(json("question", query.text())));
    }

    Optional<PublicHelp.Article> resolve(PublicFaqQuery query, String output) {
        if (!query.searchable() || "{}".equals(output)) return Optional.empty();
        var id = field(output, "articleId");
        return expected(query).filter(article -> article.id().equals(id));
    }

    private Optional<PublicHelp.Article> expected(PublicFaqQuery query) {
        if (!query.searchable()) return Optional.empty();
        var target = query.direct();
        if (target == null) {
            String normalized = PublicHelp.normalize(query.text());
            var intents = help.articles().stream().filter(item -> item.describesIntent(normalized)).limit(2).toList();
            if (intents.size() > 1) return Optional.empty();
            target = intents.isEmpty() ? query.topic() : intents.getFirst();
        }
        return Optional.ofNullable(target).filter(help.articles()::contains).filter(query::covers)
                .filter(article -> query.topic() == null || article.equals(query.topic()));
    }

    private static String field(String input, String name) {
        if (input == null || input.length() > 1100) throw new IllegalArgumentException("Invalid FAQ tool payload");
        try {
            JsonNode node = JSON.readTree(input);
            if (node.isObject() && node.size() == 1 && node.path(name).isTextual()) return node.get(name).textValue();
        } catch (JsonProcessingException invalid) {
            // 파싱 오류에도 입력한 질문이나 응답 원문을 남기지 않아요.
        }
        throw new IllegalArgumentException("Unexpected FAQ tool fields");
    }

    private static String json(String key, String value) {
        try {
            return JSON.writeValueAsString(Map.of(key, value));
        } catch (JsonProcessingException failure) {
            throw new IllegalStateException("Cannot serialize FAQ tool payload");
        }
    }
}
