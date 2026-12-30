package kr.it.reserve.assistant;

import java.util.Arrays;
import java.util.function.Predicate;
import java.util.regex.Pattern;

final class QuestionText {
    private QuestionText() {}

    static boolean containsAny(String text, String... words) {
        for (String word : words) {
            if (text.contains(word)) return true;
        }
        return false;
    }

    // 정규화한 질문에서 앞 단어가 끝난 지점부터 다음 단어만 찾아요.
    static Predicate<String> ordered(String... expressions) {
        Pattern[] words = Arrays.stream(expressions).map(Pattern::compile).toArray(Pattern[]::new);
        return text -> {
            int from = 0;
            for (Pattern word : words) {
                var match = word.matcher(text);
                if (!match.find(from)) return false;
                from = match.end();
            }
            return true;
        };
    }

    static String trimEnd(String text, String punctuation) {
        int end = text.length();
        while (end > 0 && punctuation.indexOf(text.charAt(end - 1)) >= 0) end--;
        return text.substring(0, end);
    }
}
