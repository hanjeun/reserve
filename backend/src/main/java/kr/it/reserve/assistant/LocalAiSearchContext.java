package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.error.BusinessException;
import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.PreviousTurn;
import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

record LocalAiSearchContext(String storePublicId, String keyword, String region, String date, Integer guests, String fromTime, String untilTime) {
    private static final Pattern ORDER = Pattern.compile("(?:([0-9]{1,2})번(?:째)?|"
            + "(첫|두|세|네|다섯)번째|(첫|둘|셋|넷|다섯)째)(?:가게|매장|곳)?(?:으로|로|이요|요|은|는|을|를)?");

    LocalAiSearchContext(String storePublicId, String keyword, String region, String date, Integer guests, String fromTime) {
        this(storePublicId, keyword, region, date, guests, fromTime, null);
    }
    LocalAiSearchContext {
        if (storePublicId != null) {
            storePublicId = PublicId.path("", storePublicId);
            if (storePublicId == null) throw invalid();
        }
        keyword = queryText(keyword);
        region = queryText(region);
        if (guests != null && guests < 1) throw invalid();
        try {
            if (date != null && (date.length() != 10 || !LocalDate.parse(date).toString().equals(date))) throw invalid();
            if (!validTime(fromTime) || !validTime(untilTime) || fromTime != null && untilTime != null && fromTime.compareTo(untilTime) > 0) throw invalid();
        } catch (DateTimeParseException ignored) {
            throw invalid();
        }
    }

    private static boolean validTime(String time) {
        return time == null || time.length() == 5 && LocalTime.parse(time).toString().equals(time);
    }

    private static BusinessException invalid() {
        return new BusinessException("검색 조건을 다시 확인해주세요.", HttpStatus.BAD_REQUEST);
    }

    private static String queryText(String value) {
        if (value == null || value.isBlank()) return null;
        if (value.length() > 80 || value.codePoints().anyMatch(Character::isISOControl)) throw invalid();
        return value.strip();
    }

    static int ordinal(String text) {
        var match = ORDER.matcher(text.replaceAll("\\h+", ""));
        if (!match.matches()) return -1;
        if (match.group(1) != null) return Integer.parseInt(match.group(1));
        return match.group(2) != null ? List.of("첫", "두", "세", "네", "다섯").indexOf(match.group(2)) + 1
                : List.of("첫", "둘", "셋", "넷", "다섯").indexOf(match.group(3)) + 1;
    }

    // 표시된 순서를 그대로 유지해요. 잘린 행을 건너뛰면 다른 가게를 고를 수 있어요.
    static String previousStore(PreviousTurn previous, int number) {
        if (number < 1 || number > 5) return null;
        var rows = previousStores(previous);
        return rows.size() < number ? null : rows.get(number - 1);
    }

    static List<String> previousStores(PreviousTurn previous) {
        if (previous == null || previous.answer() == null) return List.of();
        var rows = new ArrayList<String>(5);
        for (String line : previous.answer().lines().map(String::strip).toList()) {
            int split = line.lastIndexOf(" · ");
            if (split < 0) continue;
            String id = PublicId.path("", line.substring(split + 3));
            if (split == 0 || id == null || rows.contains(id) || rows.size() == 5) return List.of();
            rows.add(id);
        }
        return List.copyOf(rows);
    }

    // 공개 가게 ID는 MCP 안에서 해석하고, 모델에는 선택 여부와 검색 조건만 전달한다.
    String modelInput() {
        var fields = JsonNodeFactory.instance.objectNode();
        if (storePublicId != null) fields.put("store", "@selected");
        if (keyword != null) fields.put("keyword", keyword);
        if (region != null) fields.put("region", region);
        if (date != null) fields.put("date", date);
        if (guests != null) fields.put("guests", guests);
        if (fromTime != null) fields.put("fromTime", fromTime);
        if (untilTime != null) fields.put("untilTime", untilTime);
        return fields.isEmpty() ? "" : fields.toString();
    }

    static LocalAiSearchContext afterTool(LocalAiSearchContext previous, String tool, Map<String, Object> args, TurnResult result) {
        if (LocalAiMcp.AVAILABLE_STORES.equals(tool) || LocalAiMcp.AVAILABILITY.equals(tool)) return result.searchContext();
        var prior = previous == null ? new LocalAiSearchContext(null, null, null, null, null, null) : previous;
        if (LocalAiMcp.STORES.equals(tool)) {
            String keyword = queryText((String) args.get("keyword"));
            String region = queryText((String) args.get("region"));
            if (keyword == null && region == null) return null;
            if (OfflineLookup.WITHOUT_DEPOSIT.equals(keyword)) {
                String only = result.stores().size() == 1 ? result.stores().getFirst().publicId() : null;
                return new LocalAiSearchContext(only, keyword, region, null, null, null);
            }
            String selected = result.stores().size() == 1 ? result.stores().getFirst().publicId()
                    : result.stores().stream().anyMatch(store -> Objects.equals(store.publicId(), prior.storePublicId)) ? prior.storePublicId : null;
            boolean related = selected != null && selected.equals(prior.storePublicId)
                    || keyword != null && keyword.equals(prior.keyword) || region != null && region.equals(prior.region);
            return new LocalAiSearchContext(selected, keyword, region, related ? prior.date : null, related ? prior.guests : null, related ? prior.fromTime : null, related ? prior.untilTime : null);
        }
        if (result.stores().isEmpty()) return null;
        String resolved = result.stores().size() == 1 && !result.needsCondition() ? result.stores().getFirst().publicId() : null;
        if (LocalAiMcp.DETAILS.equals(tool) && resolved != null) {
            return new LocalAiSearchContext(resolved, prior.keyword, prior.region, prior.date, prior.guests, prior.fromTime, prior.untilTime);
        }
        return null;
    }
}
