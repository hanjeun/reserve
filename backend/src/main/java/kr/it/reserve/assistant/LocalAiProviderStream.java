package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.DeserializationFeature;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

import static kr.it.reserve.global.error.ChatException.aiUnavailable;

final class LocalAiProviderStream {
    private static final int MAX_STREAM_CHARS = 1_048_576;
    private static final int MAX_EVENT_CHARS = 65_536;
    private static final int MAX_TEXT_CHARS = 32_768;
    private static final String MARKER = "[[faq:";
    private final ObjectMapper mapper;
    private final boolean toolsDisabled;
    private final Consumer<String> delta;
    private String itemId;
    private int outputIndex;
    private int textLength;
    private boolean published;
    private String pending = "";
    private boolean hold;

    LocalAiProviderStream(ObjectMapper mapper, boolean toolsDisabled, boolean verifyFirst, Consumer<String> delta) {
        this.mapper = mapper;
        this.toolsDisabled = toolsDisabled;
        this.hold = verifyFirst;
        this.delta = delta;
    }

    boolean toolsDisabled() { return toolsDisabled; }
    boolean hasForwardedText() { return published; }

    JsonNode read(InputStream body) throws IOException {
        var reader = new BufferedReader(new InputStreamReader(body, StandardCharsets.UTF_8.newDecoder()));
        var line = new StringBuilder();
        var data = new StringBuilder();
        boolean carriage = false;
        for (int count = 0, value; (value = reader.read()) != -1; count++) {
            if (count >= MAX_STREAM_CHARS || data.length() + line.length() > MAX_EVENT_CHARS) throw aiUnavailable();
            if (value == '\n' && carriage) { carriage = false; continue; }
            carriage = value == '\r';
            if (!carriage && value != '\n') {
                line.append((char) value);
            } else {
                if (line.isEmpty() && !data.isEmpty()) {
                    var terminal = event(data.toString());
                    if (terminal != null) return terminal;
                    data.setLength(0);
                } else if (line.toString().startsWith("data:")) {
                    int start = line.length() > 5 && line.charAt(5) == ' ' ? 6 : 5;
                    if (!data.isEmpty()) data.append('\n');
                    data.append(line, start, line.length());
                }
                line.setLength(0);
            }
        }
        throw aiUnavailable();
    }

    private JsonNode event(String data) throws IOException {
        if ("[DONE]".equals(data)) throw aiUnavailable();
        JsonNode event = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(data);
        if (event == null || !event.isObject()) throw aiUnavailable();
        switch (event.path("type").asText()) {
            case "response.output_item.added" -> {
                var item = event.path("item");
                if ("function_call".equals(item.path("type").asText())) {
                    if (hasForwardedText()) throw aiUnavailable();
                    hold = true;
                } else if ("message".equals(item.path("type").asText()) && "assistant".equals(item.path("role").asText())) {
                    String phase = item.path("phase").asText("");
                    if (("final_answer".equals(phase) || (toolsDisabled && phase.isEmpty())) && item.path("id").isTextual() && event.path("output_index").isInt()) {
                        itemId = item.path("id").textValue();
                        outputIndex = event.path("output_index").intValue();
                    }
                }
            }
            case "response.output_text.delta" -> {
                if (!hold && itemId != null && itemId.equals(event.path("item_id").asText()) && event.path("output_index").asInt(-1) == outputIndex) {
                    if (!event.path("delta").isTextual()) throw aiUnavailable();
                    publish(event.path("delta").textValue());
                }
            }
            case "response.completed", "response.incomplete" -> {
                if (!event.path("response").isObject()) throw aiUnavailable();
                return event.get("response");
            }
            case "response.failed" -> throw OpenAiStoreSearch.failure(event.path("response").path("error").path("code").asText());
            case "error" -> throw OpenAiStoreSearch.failure(event.path("code").asText());
            default -> { /* 최종 응답 이외의 추론·도구 인수·진단 정보는 공개하지 않는다. */ }
        }
        return null;
    }

    private void publish(String piece) {
        textLength += piece.length();
        if (textLength > MAX_TEXT_CHARS) throw aiUnavailable();
        String text = pending + piece;
        int marker = text.indexOf(MARKER);
        if (marker >= 0) {
            hold = true;
            if (marker > 0) forward(text.substring(0, marker));
            return;
        }
        int retained = Math.min(MARKER.length() - 1, text.length());
        while (retained > 0 && !text.endsWith(MARKER.substring(0, retained))) retained--;
        int end = text.length() - retained;
        if (end > 0) forward(text.substring(0, end));
        pending = text.substring(end);
    }

    private void forward(String text) {
        delta.accept(text);
        published = true;
    }
}
