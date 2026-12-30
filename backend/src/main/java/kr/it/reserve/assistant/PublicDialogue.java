package kr.it.reserve.assistant;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.modelcontextprotocol.spec.McpSchema;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static kr.it.reserve.assistant.LocalAiAssistantController.HelpSource;
import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

final class PublicDialogue {
    private static final Pattern VISITING_GUEST = Pattern.compile("(?:손님|고객)[이은]|(?:예약자|방문자|이용자)[가는]");
    private static final Pattern OTHER_VISITOR = Pattern.compile(
            "직원|점주|사장|업주|사업자|운영자|관리자|파트너|가게(?:에서|가|는|측)|매장(?:에서|이|은|측)|현장접수|웨이팅|각각");
    static final String TOOL = "answer_question";
    private static final String UNKNOWN = "확인할 수 있는 RESERVE 공개 안내에 그 조건이 나와 있지 않아서 정확한 답을 모르겠어요.";
    private static final Map<String, Object> MISSING_PART = Map.of("type", "string", "minLength", 1, "maxLength", 80,
            "description", "근거가 없는 결론을 물은 구절을 현재 질문에서 발췌해요. '~해도' 같은 전제만 옮기지 마세요.");

    private record Section(String title, List<String> paragraphs, List<String> steps) {}
    private record Passage(String text, HelpSource source) {}
    private final Map<String, Passage> passages = new LinkedHashMap<>();
    private final String catalog;
    private final McpSchema.Tool responseTool;

    private McpSchema.Tool buildResponseTool() {
        var ids = Map.of("type", "array", "minItems", 1, "maxItems", 4,
                "items", Map.of("type", "string", "enum", List.copyOf(passages.keySet())));
        var answeredPart = Map.of("type", "string", "minLength", 1, "maxLength", 120,
                "description", "원문이 답하는 별도 질문 부분을 현재 사용자 메시지에서 그대로 발췌해요.");
        var formats = List.of(
                form(List.of("general", "clarify"), Map.of("text", Map.of("type", "string", "minLength", 1))),
                form(List.of("supported"), Map.of("passages", ids)),
                form(List.of("unknown"), Map.of("missingPart", MISSING_PART)),
                form(List.of("partial"), Map.of("passages", ids, "missingPart", MISSING_PART, "answeredPart", answeredPart)));
        return McpSchema.Tool.builder(TOOL, object(Map.of("reply", Map.of("anyOf", formats))))
                .description("공개 이용안내로 답하거나 일반 지식으로 답하거나 뜻을 확인해요. supported/partial이면 질문에 직접 답하는 원문 ID만 passages에 넣으세요. "
                        + "partial은 별도로 물은 두 사항 중 일부만 확인할 수 있을 때 사용해요.")
                .build();
    }

    private static Map<String, Object> form(List<String> kinds, Map<String, ?> fields) {
        var properties = new LinkedHashMap<String, Object>(fields);
        properties.put("kind", Map.of("type", "string", "enum", kinds));
        return object(properties);
    }

    private static Map<String, Object> object(Map<String, ?> fields) {
        return Map.of("type", "object", "additionalProperties", false, "properties", fields,
                "required", fields.keySet().stream().sorted().toList());
    }

    PublicDialogue(ObjectMapper mapper, List<PublicHelp.Article> faq) {
        for (var item : faq) passages.put(item.id(), new Passage(item.a(), item.source()));
        try (var input = new ClassPathResource("chat/ai/guideSections.json").getInputStream()) {
            var guides = mapper.readValue(input, new TypeReference<Map<String, Map<String, Section>>>() {});
            guides.forEach((group, sections) -> sections.forEach((id, section) -> {
                var source = new HelpSource(section.title(), "/guide/" + group + "#" + id);
                String prefix = group + "." + id + ".";
                var lines = new ArrayList<>(section.paragraphs());
                if (section.steps() != null) lines.addAll(section.steps());
                for (int i = 0; i < lines.size(); i++) passages.put(prefix + (i + 1), new Passage(lines.get(i), source));
            }));
        } catch (IOException error) {
            throw new IllegalStateException("Public guide resource is unavailable", error);
        }
        catalog = passages.entrySet().stream()
                .map(e -> e.getKey() + " | " + e.getValue().source().title() + " | " + e.getValue().text())
                .collect(Collectors.joining("\n"));
        responseTool = buildResponseTool();
    }

    String catalog() { return catalog; }
    McpSchema.Tool responseTool() { return responseTool; }

    Optional<TurnResult> localGuide(String question) {
        return PublicGuideLookup.find(question)
                .flatMap(topic -> Optional.ofNullable(passages.get(topic.id()))
                        .filter(passage -> topic.supports(question, passage.source().title(), passage.text())))
                .filter(passage -> PublicQuestionScope.supportsQuantity(question, passage.text()))
                .map(passage -> new TurnResult(false, List.of(), List.of(), passage.text(), List.of(), List.of(passage.source())));
    }

    TurnResult answer(String question, Object reply) {
        if (!(reply instanceof Map<?, ?> arguments) || !(arguments.get("kind") instanceof String kind)) return TurnResult.note(UNKNOWN);
        if ("general".equals(kind) || "clarify".equals(kind)) {
            if (arguments.size() != 2 || !(arguments.get("text") instanceof String text)
                    || text.isBlank() || text.contains("[[faq:")) return TurnResult.note(UNKNOWN);
            return TurnResult.note(text.strip());
        }
        // 빠진 조건은 사용자가 쓴 문구만 표시하고 출처와 본문은 서버가 보관한 원문에서만 만든다.
        String fragment = arguments.get("missingPart") instanceof String value && value.length() <= 80
                ? PublicQuestionScope.quotedPart(question, value) : null;
        boolean knownQuestion = fragment != null && !PublicQuestionScope.onlyCondition(fragment);
        if ("unknown".equals(kind)) return TurnResult.note(knownQuestion ? "공개 안내를 찾아봤지만 이 부분은 확인할 수 없어요." : UNKNOWN);
        String missing = knownQuestion
                ? "‘" + fragment + "’에 대해서는 공개 안내에서 확인할 수 없어요." : UNKNOWN;
        boolean partial = "partial".equals(kind);
        String requested = partial && arguments.get("answeredPart") instanceof String part ? part : question;
        if (partial && (fragment == null || requested.length() > 120 || !PublicQuestionScope.requestsBoth(question, requested, fragment))) {
            return TurnResult.note(missing);
        }
        if (!List.of("supported", "partial").contains(kind) || !(arguments.get("passages") instanceof List<?> ids)
                || ids.isEmpty() || ids.size() > 4) return TurnResult.note(UNKNOWN);
        var selected = new ArrayList<Passage>();
        for (var id : ids) {
            var passage = passages.get(id);
            if (passage == null) return TurnResult.note(UNKNOWN);
            // 신청·등록 경로가 겹치면 답변과 출처를 같은 이용안내 원문으로 맞춘다.
            if ("store-registration".equals(id)) {
                if (ids.contains("business.register.1")) continue;
                passage = passages.getOrDefault("business.register.2", passage);
            }
            if (!selected.contains(passage)) selected.add(passage);
        }
        // 예약 손님이 할 일만 물었다면 현장 접수·직원 스캔 안내가 함께 선택돼도 분리한다.
        if (ids.contains("user.qr.1") && ids.size() > 1 && asksOnlyAboutVisitingGuest(requested)) {
            selected.removeIf(passage -> passage.source().path().equals("/guide/business#qr"));
        }
        // 일부 답변의 출처는 서버가 확인한 한 가지 요청에 연결한다.
        if (partial) {
            var source = selected.getFirst().source();
            selected.removeIf(passage -> !passage.source().equals(source));
        }
        String answer = selected.stream().map(Passage::text).collect(Collectors.joining("\n\n"));
        if (!PublicQuestionScope.supportsQuantity(requested, answer)) return TurnResult.note(missing);
        if (partial) answer += "\n\n" + missing;
        return new TurnResult(false, List.of(), List.of(), answer, List.of(), selected.stream().map(Passage::source).distinct().toList());
    }

    private static boolean asksOnlyAboutVisitingGuest(String question) {
        String text = PublicHelp.normalize(question);
        return text.contains("예약") && text.contains("qr")
                && QuestionText.containsAny(text, "확정", "체크인", "방문")
                && VISITING_GUEST.matcher(text).find()
                && !OTHER_VISITOR.matcher(text).find();
    }
}
