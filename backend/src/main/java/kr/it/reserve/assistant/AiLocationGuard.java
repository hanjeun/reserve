package kr.it.reserve.assistant;

import kr.it.reserve.config.LocationLogFilter;

import java.text.Normalizer;
import java.util.regex.Pattern;

/** 일부만 지워도 문맥이나 다른 메시지와 합쳐 위치를 복원할 수 있어 요청 단위로 거절해요. */
final class AiLocationGuard {
    private static final Pattern INVISIBLE = Pattern.compile("\\p{Cf}");
    private static final Pattern LOCATION = Pattern.compile(
            "(?i)\\bgeo:|(?:maps?\\.(?:kakao|naver|google|apple)\\.|maps\\.app\\.goo\\.gl/|google\\.[a-z.]+/maps/)"
            + "|(?:북위|남위|동경|서경)\\s*\\d|\\d\\s*(?:°|도\\s*\\d{1,2}\\s*분)"
            + "|(?<![\\d.])\\d{1,3}\\.\\d{4,}"
            + "|(?<![\\d.])\\d{1,3}\\.\\d++[\\s,;/|]+[+\\-−]?\\d{1,3}\\.\\d"
            + "|(?<![a-z])(?:x|y|gps)[\"']?\\s*[:=]\\s*[\"']?[+\\-−]?\\d{1,7}(?:\\.\\d|\\d{5})");

    private AiLocationGuard() {}

    static boolean sensitive(String text) {
        if (text == null || text.isBlank()) return false;
        return LocationLogFilter.sensitive(normalize(text), value -> LOCATION.matcher(normalize(value)).find());
    }

    private static String normalize(String value) {
        return INVISIBLE.matcher(Normalizer.normalize(value, Normalizer.Form.NFKC)).replaceAll("");
    }

    static void requireSafe(String text) {
        if (sensitive(text)) throw new LocalAiFailure(LocalAiFailure.Reason.LOCATION_PROTECTED);
    }

    static void requireSafe(LocalAiAssistantController.Turn turn) {
        requireSafe(turn.question());
        requireSafe(turn.resumeText());
        if (turn.previous() != null) {
            requireSafe(turn.previous().question());
            requireSafe(turn.previous().answer());
        }
        if (turn.searchContext() != null) requireSafe(turn.searchContext().modelInput());
    }
}
