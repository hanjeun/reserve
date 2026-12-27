package kr.it.reserve.assistant;

import kr.it.reserve.store.dto.StoreResponse;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Supplier;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;

/** 직전 목록의 순서와 공개 가게만 참조해요. 빈자리와 영업 정보는 매번 다시 읽어요. */
final class LocalAiStoreQuestions {
    private static final Pattern REFINE = Pattern.compile(
            "(?:[그이]중(?:에서|에)?|그가운데|여기서|거기서)(?:예약금|보증금|노쇼방지금)(?:이|을|은)?"
            + "(?:안받는|없는|0원인|무료인)(?:가게|곳|매장|데)?(?:만|을|를)?(?:골라|찾아|보여|알려|부탁해)?(?:줘요?|주세요|줄래요?)?");
    private static final Pattern HOURS = Pattern.compile(
            "(?:(?<firstDay>오늘|내일|모레)\\h+)?(?:(?<store>[가-힣a-zA-Z0-9 .&_-]{1,80}?)\\h+)?"
            + "(?:(?<day>오늘|내일|모레)\\h+)?(?<field>영업\\h*시간|운영\\h*시간|(?:정기\\h*|임시\\h*)?휴무일|"
            + "(?:몇\\h*시(?:까지|에|부터)|언제)\\h*(?:영업해|해|열어|닫아)|문\\h*열어|몇\\h*시까지)"
            + "(?:이|은|을|가|는|를)?\\h*(?:좀\\h*)?(?:언제야|언제예요|어떻게\\h*돼|알려\\h*줘|알려\\h*주세요|보여\\h*줘|확인해\\h*줘)?(?:요)?[?？!.]*");
    private static final Pattern SLOTS = Pattern.compile(
            "(?:예약\\h*가능한(?=\\h|$)|예약할\\h*수\\h*있는|빈\\h*자리(?:가\\h*있는)?"
            + "|(?<=명|인)이?\\h+갈(?=\\h)(?!\\h*수))");
    private static final Pattern ENDING = Pattern.compile(
            "(?:을|를)?\\h*(?:좀\\h*)?(?:찾아|알려|보여|추천해?|검색해?|확인해|있어|있나요|있을까)(?:\\h*(?:줘요?|주세요|줄래요?|요))?$");
    private static final Pattern UNSUPPORTED = Pattern.compile(
            "취소|변경|거절|말고|대신|제외|말아|하지|안\\h*해|예약금|보증금|결제|환불|개인|회원|내역|웨이팅|신청|"
            + "접수|주소|연락처|\\d{7}|부터|이후|이전|까지|사이|[~～–—]|쯤|무렵|전후|주말|[\\r\\n]");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

    private LocalAiStoreQuestions() {}

    static boolean refine(String question) {
        return REFINE.matcher(PublicHelp.normalize(question)).matches();
    }

    sealed interface Focus permits VisibleStores, Hours {}
    record VisibleStores(List<String> ids) implements Focus {}

    record Hours(String store, LocalDate day, boolean closures) implements Focus {
        String resolve(Turn turn) {
            String reference = store.replaceFirst("(?:의|은|는)$", "");
            int number = LocalAiSearchContext.ordinal(reference);
            if (number >= 0) return turn.searchContext() == null ? null : LocalAiSearchContext.previousStore(turn.previous(), number);
            if (reference.matches("(?:거기|그곳|그 가게|그 매장)")) return "@selected";
            if (reference.matches("(?:여기|이 가게|이 매장|현재 가게)")) return "@current";
            if (store.isEmpty()) {
                if (turn.searchContext() != null && turn.searchContext().storePublicId() != null) return "@selected";
                return turn.currentStorePublicId() == null ? null : "@current";
            }
            return store;
        }

        String answer(StoreResponse value, LocalDate today) {
            var closed = value.getClosedDays() == null ? List.<Integer>of() : value.getClosedDays();
            var dates = value.getClosedDates() == null ? List.<String>of() : value.getClosedDates();
            if (day != null) {
                String date = day.toString();
                if (value.getOpenDate() != null && date.compareTo(value.getOpenDate()) < 0
                        || value.getCloseDate() != null && date.compareTo(value.getCloseDate()) > 0) {
                    return date + "은 운영 기간이 아니에요.";
                }
                if (closed.contains(day.getDayOfWeek().getValue()) || dates.contains(date)) return date + "은 휴무일이에요.";
                if (closures) return date + "은 휴무일로 등록되어 있지 않아요.";
            }
            var lines = new ArrayList<String>();
            if (closures) {
                var weekdays = closed.stream().filter(d -> d >= 1 && d <= 7).distinct().sorted()
                        .map(d -> DayOfWeek.of(d).getDisplayName(TextStyle.FULL, Locale.KOREAN)).toList();
                if (!weekdays.isEmpty()) lines.add("정기 휴무 · " + String.join(", ", weekdays));
                var upcoming = dates.stream().filter(d -> d.compareTo(today.toString()) >= 0).sorted().limit(5).toList();
                if (!upcoming.isEmpty()) lines.add("가까운 임시 휴무 · " + String.join(", ", upcoming));
                if (lines.isEmpty()) lines.add("등록된 휴무일이 없어요.");
            } else {
                if (value.getOpenTime() != null && value.getCloseTime() != null) {
                    lines.add("영업시간 · " + TIME.format(value.getOpenTime()) + "–" + TIME.format(value.getCloseTime()));
                } else lines.add("등록된 영업시간이 없어요.");
                if (value.getBreakStartTime() != null && value.getBreakEndTime() != null) {
                    lines.add("휴게시간 · " + TIME.format(value.getBreakStartTime()) + "–" + TIME.format(value.getBreakEndTime()));
                }
            }
            return String.join("\n", lines);
        }
    }

    static Hours hours(String question, LocalDate today) {
        var match = HOURS.matcher(question.strip());
        if (!match.matches() || match.group("day") != null && match.group("firstDay") != null) return null;
        String name = match.group("store") == null ? "" : match.group("store").strip();
        if (UNSUPPORTED.matcher(name).find() || name.matches(".*(?:예약|정보|알려|찾아|말고|오늘|내일|모레).*")) return null;
        String day = match.group("day") == null ? match.group("firstDay") : match.group("day");
        LocalDate date = day == null ? null : today.plusDays(switch (day) { case "내일" -> 1; case "모레" -> 2; default -> 0; });
        return new Hours(name, date, match.group("field").contains("휴무"));
    }

    static Supplier<TurnResult> availability(Turn turn, LocalDate today, BiFunction<String, Map<String, Object>, TurnResult> lookup) {
        String text = LocalAiBookingTerms.normalized(turn.question()).replaceFirst("[?？!.]+$", "");
        var slots = SLOTS.matcher(text);
        if (UNSUPPORTED.matcher(text).find() || !slots.find()) return null;
        String body = slots.replaceFirst(" ");
        var terms = LocalAiBookingTerms.parse(body, today);
        if (terms.issue() != null) return () -> TurnResult.note(terms.issue());
        if (terms.needsPeriod()) return () -> TurnResult.note("오전과 오후 중 어느 시간인가요?");
        if (terms.date() == null) return () -> TurnResult.note("언제 방문하실 예정인가요?");
        String target = ENDING.matcher(terms.store()).replaceFirst("");
        target = target.strip().replaceAll("\\h+", " ");
        boolean evening = terms.time() == null && target.matches("(?:.* )?저녁(?:에)?(?: .*|$)");
        if (evening) target = target.replaceFirst("(?:^| )저녁에?(?: |$)", " ").strip();
        if (target.matches(".*(?:가능|시간|아침|저녁|오전|오후|밤|어디|얼마|있어|알려|언제|[?？!]).*")) return null;
        int ordinal = LocalAiSearchContext.ordinal(target);
        if (ordinal >= 0 || target.matches("거기|그곳|그 가게|여기|이 가게")) {
            String selected = ordinal >= 0 ? LocalAiSearchContext.previousStore(turn.previous(), ordinal)
                    : target.matches("여기|이 가게") ? turn.currentStorePublicId()
                    : turn.searchContext() == null ? null : turn.searchContext().storePublicId();
            if (selected == null || ordinal >= 0 && turn.searchContext() == null) {
                return () -> TurnResult.note("빈자리를 확인할 가게 이름을 알려주세요.");
            }
            var args = LocalAiAvailability.availabilityArgs(selected, terms.date(), terms.guests(), terms.time(), false);
            if (evening) args.put("period", "evening");
            return () -> lookup.apply(LocalAiMcp.AVAILABILITY, args);
        }
        var area = OfflineLookup.AREA.matcher(target);
        String region = null;
        if (area.matches()) {
            region = area.group(1);
            target = area.group(2).strip();
        }
        int boundary = target.indexOf("에서");
        if (boundary >= 0) {
            String part = target.substring(0, boundary).strip();
            region = region == null ? part : region + " " + part;
            target = target.substring(boundary + 2).strip();
        }
        if (target.matches("가게|매장|곳|자리|가")) target = "";
        var args = new HashMap<String, Object>();
        args.put("date", terms.date());
        args.put("guests", terms.guests());
        args.put("keyword", target.isBlank() ? null : target);
        args.put("region", region);
        args.put("fromTime", terms.time());
        args.put("untilTime", terms.time());
        args.put("period", evening ? "evening" : null);
        args.put("reuseConditions", false);
        return () -> lookup.apply(LocalAiMcp.AVAILABLE_STORES, args);
    }
}
