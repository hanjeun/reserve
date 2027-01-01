package kr.it.reserve.config;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import ch.qos.logback.core.filter.Filter;
import ch.qos.logback.core.spi.FilterReply;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/** 로그와 오류 전송에 같은 기준을 적용한다. 원문을 잘라 보내도 나머지 필드로 위치를 복원할 수 있다. */
public final class LocationLogFilter extends Filter<ILoggingEvent> {
    private static final String INDEX_LOGGER = "kr.it.reserve.store.service.JusoDistanceIndex";
    private static final Pattern COORDINATE = Pattern.compile(
            "(?i)addr(?:Coord|Link)Api|business\\.juso\\.go\\.kr|juso[_ .-]?(?:coord|distance|building|address)|"
            + "confmKey|bdMgtSn|rnMgtSn|admCd|udrtYn|buldMnnm|buldSlno|roadAddr|jibunAddr|"
            + "/api/(?:v\\d+/)?address\\b|sort[\"']?\\s*[:=]\\s*[\"']?distance|위도|경도|좌표|"
            + "epsg[: _-]?5179|distanceBand|distanceCandidates|kilometres|(?:east|north)Metres|"
            + "(?<![a-z])(?:east|north)[\"']?\\s*[:=]|"
            + "latitude|longitude|latlng|latlon|coordinates?|easting|northing|"
            + "(?<![a-z0-9])(?:store|user|current|visitor|center|geo)?(?:ent[_-]?[XY]|coords?|lng|lat|lon)(?![a-z0-9])");
    private static final Pattern PAIR = Pattern.compile(
            "(?<![0-9])\\d{1,3}\\.\\d{2,}\\s{0,8}['\"]?[,;/+ ]\\s{0,8}['\"]?-?\\d{1,3}\\.\\d{2,}|"
            + "(?<![0-9])\\d{6,7}(?:\\.\\d+)?\\s{0,8}['\"]?[,;/+ ]\\s{0,8}['\"]?\\d{6,7}(?:\\.\\d+)?(?![0-9])");
    private static final Pattern NON_LOCATION = Pattern.compile(
            "(?i)(?<![a-z0-9])(?:d[\"']?\\s*[:=]\\s*[\"']m[mlhvcsqtaze.,+\\d\\s-]+[\"']|"
            + "(?:(?:user|order|payment|store|reservation|request)_?)?ids?[\"']?(?:\\s*[:=]\\s*|\\s+)\\[?[\"']?\\d{1,12}"
            + "(?:[\"']?\\s*,\\s*[\"']?\\d{1,12}){1,64}(?![\\d.])|"
            + "(?:[a-z_]{0,32}bytes|memory|heap|메모리|바이트)[\"']?(?:\\s*[:=]\\s*|\\s+)[\"']?\\d{1,12}\\s*/\\s*\\d{1,12}(?![\\d.]))|"
            + "(?<![\\d.])\\d{1,12}\\s*/\\s*\\d{1,12}\\s*(?:bytes?|[kmgt]i?b|바이트)\\b");
    private static final Pattern ENCODED = Pattern.compile("%[\\da-fA-F]{2}");
    // 전송용 JSON에서 한 번 더 이스케이프된 문자도 하나의 코드 단위로 검사해요.
    private static final Pattern UNICODE = Pattern.compile("(?<!\\\\)\\\\++u([\\da-fA-F]{4})");
    private static final Pattern INVISIBLE = Pattern.compile("\\p{Cf}");
    private static final Pattern SEPARATOR = Pattern.compile("(?<!\\\\)\\\\++([\"/])");

    static boolean sensitive(String value) {
        return sensitive(value, ignored -> false);
    }

    public static boolean sensitive(String value, Predicate<String> extra) {
        if (value == null || value.isEmpty()) return false;
        for (int pass = 0; pass <= 2; pass++) {
            // 중첩 JSON의 필드 경계와 경로 구분자를 복원해요.
            if (value.indexOf('\\') >= 0) value = SEPARATOR.matcher(value).replaceAll("$1");
            if (hasLocation(value, extra)) return true;
            // URL·JSON 안에 숨은 문자도 검사하되 원문의 필드 경계를 놓치지 않아요.
            String normalized = INVISIBLE.matcher(Normalizer.normalize(value, Normalizer.Form.NFKC)).replaceAll("");
            if (!normalized.equals(value) && hasLocation(normalized, extra)) return true;
            value = normalized;
            if (!ENCODED.matcher(value).find() && !UNICODE.matcher(value).find()) return false;
            if (pass == 2) return true;
            try {
                value = URLDecoder.decode(value.replaceAll("%(?![\\da-fA-F]{2})", "%25"), StandardCharsets.UTF_8);
                value = UNICODE.matcher(value).replaceAll(m -> java.util.regex.Matcher.quoteReplacement(
                        Character.toString(Integer.parseInt(m.group(1), 16))));
            } catch (IllegalArgumentException ignored) {
                return true;
            }
        }
        return true;
    }

    private static boolean hasLocation(String value, Predicate<String> extra) {
        if (COORDINATE.matcher(value).find() || extra.test(value)) return true;
        // 이름이 분명한 식별자 목록·용량·SVG 경로만 숫자쌍 검사에서 제외해요.
        return PAIR.matcher(value).find() && PAIR.matcher(NON_LOCATION.matcher(value).replaceAll("_")).find();
    }

    @Override
    public FilterReply decide(ILoggingEvent event) {
        if (sensitive(event.getFormattedMessage()) || sensitive(event.getThreadName())) return FilterReply.DENY;
        // 고정 클래스 이름만으로는 색인 갱신 실패 경고를 버리지 않아요.
        String logger = event.getLoggerName();
        if (!INDEX_LOGGER.equals(logger) && sensitive(logger)) return FilterReply.DENY;
        if (event.getThrowableProxy() != null && sensitiveCause(event.getThrowableProxy(), 0)) return FilterReply.DENY;
        return FilterReply.NEUTRAL;
    }

    private static boolean sensitiveCause(IThrowableProxy cause, int depth) {
        if (cause == null) return false;
        if (depth > 20 || sensitive(cause.getClassName()) || sensitive(cause.getMessage())) return true;
        if (cause.getSuppressed() != null) {
            for (var child : cause.getSuppressed()) {
                if (sensitiveCause(child, depth + 1)) return true;
            }
        }
        return sensitiveCause(cause.getCause(), depth + 1);
    }
}
