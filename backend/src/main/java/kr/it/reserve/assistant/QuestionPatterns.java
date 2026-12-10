package kr.it.reserve.assistant;

import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import java.util.regex.Pattern;

final class QuestionPatterns {
    private static final Properties VALUES = load();

    private QuestionPatterns() {}

    static Pattern compile(String name) {
        String value = VALUES.getProperty(name);
        if (value == null) throw new IllegalStateException("Missing question pattern: " + name);
        return Pattern.compile(value);
    }

    private static Properties load() {
        try (var input = new InputStreamReader(new ClassPathResource("chat/ai/question-patterns.properties").getInputStream(),
                StandardCharsets.UTF_8)) {
            var properties = new Properties();
            properties.load(input);
            return properties;
        } catch (IOException error) {
            throw new IllegalStateException("Question patterns are unavailable", error);
        }
    }
}
