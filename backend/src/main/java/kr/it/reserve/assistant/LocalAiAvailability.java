package kr.it.reserve.assistant;

import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.reservation.dto.SlotAvailabilityResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;

final class LocalAiAvailability {
    private static final int MAX_CANDIDATES = 5;
    private static final int MAX_DISPLAY_TIMES = 12;
    private static final int MAX_GUESTS = 20;
    private static final Pattern PARTY_ONLY = Pattern.compile("(?:그럼|그러면)?\\h*([0-9]{1,9})\\h*(?:명|인)(?:은|는|이면|면|으로)?(?:요)?\\h*[?？!.]*");
    private static final String BOOKING_DAY = "오늘|내일|모레|지금|\\d{4}-\\d{2}-\\d{2}";
    private static final Pattern TIME_ALTERNATIVE = Pattern.compile("말고|대신");
    private static final Pattern STATED_TIME = Pattern.compile("(?<![\\p{L}\\p{N}])" + LocalAiBooking.CLOCK_TIME
            + "(?=$|\\s|[?？!.,~～–—-]|에|으로|로|은|는|이|까지|부터|쯤|경|전|후)");
    private static final Pattern TIME_RANGE = Pattern.compile("부터|까지|이후|이전|사이|전후|쯤|무렵|즈음|[~～–—]|말고|대신");
    private static final Pattern TIME_BOUND = Pattern.compile("^\\h*(?:(?:이?전|이?후|경|가량|이상|이내)(?![가-힣])|[+-])");
    private static final Pattern PERIOD_ONLY = Pattern.compile("(오전|오후)(?:요|이요|에|로)?\\h*[?？!.]*");
    private static final String PERIOD_QUESTION = "오전과 오후 중 어느 쪽인지 알려주세요.";
    private static final Pattern FOLLOWUP_TIME = Pattern.compile("(?:(?:그럼|그러면)\\h+)?(?:(?<date>" + BOOKING_DAY + ")(?:에)?\\h+)?"
            + LocalAiBooking.CLOCK_TIME + "\\h*(?:은|는|으로|로)?(?:요)?\\h*[?？!.]*");
    private static final Pattern TIMED_LOOKUP = Pattern.compile(
            "(?<store>[^\\v]{1,80}?)\\h+(?<date>" + BOOKING_DAY + ")(?:에)?\\h*" + LocalAiBooking.CLOCK_TIME
                    + "\\h*(?:(?<guests>[0-9]{1,9})\\h*(?:명|인))?\\h*"
                    + "(?:(?:예약\\h*)?가능(?:해요?|한가요|할까요|할까)?)?\\h*[?？!.]*");
    private static final Pattern NAMED_BOOKING = Pattern.compile("(?:(?:응|어|네|엉|혹시)\\h+)?(?:(" + BOOKING_DAY + ")\\h+)?(.{1,80}?)\\h+예약(?:을)?\\h*(.{0,120})");
    private static final Pattern BOOKING_DAY_IN_CLAUSE = Pattern.compile("(?<![\\p{L}\\p{N}])(" + BOOKING_DAY + ")(?:에|은)?(?![\\p{L}\\p{N}])");
    private static final Pattern BOOKING_REQUEST = Pattern.compile("^(?:하고\\h*싶(?:어(?:요)?|은데(?:요)?|습니다)|해\\h*(?:줘|주세요)|하려고(?:요)?)[,!.?？！]*\\h*");
    private static final Pattern BOOKING_AVAILABILITY = Pattern.compile("(?:가능(?:해요?|한가요|한?\\h*시간(?:대)?(?:\\h*알려\\h*(?:줘|주세요))?)?|시도)?\\h*[?？!.]*");
    private static final Pattern CHANGE_STORE = Pattern.compile("(?:아니(?:요)?[,.]?\\h+)?[^\\r\\n]{1,80}?\\h+말고\\h+(.{1,80}?)(?:으로|로)(?:요)?\\h*[?？!.]*");
    private static final Pattern OTHER_STORE = Pattern.compile("(.{1,80}?)(?:은|는)\\h*[?？]");
    private static final Pattern CONFIRM_STORE = Pattern.compile("(?:(?:어|응|네)\\h+)?(?:그\\h*가게|거기)(?:요)?\\h*[?？!.]*");
    private static final Pattern KOREAN_DATE = Pattern.compile("(\\d{4})년\\h*(\\d{1,2})월\\h*(\\d{1,2})일(?:으로|로)?(?:요)?\\h*[?？!.]*");
    private static final Pattern SIMPLE_DATE = Pattern.compile("(오늘|내일|모레|\\d{4}-\\d{2}-\\d{2})(?:으로|로)?(?:요)?\\h*[?？!.]*");
    private static final Pattern COMPLETION = Pattern.compile("(?:오케이[,!.]?\\h*)?(?:(?:예약|다)\\h*)?(?:됐어|됐나요|되었어|되엇어|된\\h*거야|완료됐어)(?:요)?\\h*[?？!.]*");

    record NamedBooking(String store, String date, boolean direct) {}
    record DirectLookup(String store, String date, boolean reuseConditions, boolean completion) {}
    record TimedLookup(String store, String date, String time, Integer guests) {}
    record TimeChange(String date, String time, boolean needsPeriod) {}

    static TimedLookup timedLookup(String question) {
        var match = TIMED_LOOKUP.matcher(question.strip());
        if (!match.matches()) return null;
        String guests = match.group("guests");
        return new TimedLookup(match.group("store").strip(), relativeDate(match.group("date")), LocalAiBooking.timeOf(match),
                guests == null ? null : Integer.valueOf(guests));
    }

    static Map<String, Object> selectedPartyChange(Turn turn) {
        var count = PARTY_ONLY.matcher(turn.question().strip());
        if (!count.matches() || !hasAvailabilitySelection(turn)) return null;
        return availabilityArgs("@selected", null, Integer.parseInt(count.group(1)), true);
    }

    static TimeChange selectedTimeChange(Turn turn) {
        var prior = turn.searchContext();
        if (prior == null || prior.storePublicId() == null || prior.date() == null) return null;
        String question = turn.question().strip();
        var period = PERIOD_ONLY.matcher(question);
        var previous = turn.previous();
        if (period.matches() && previous != null && PERIOD_QUESTION.equals(previous.answer())) {
            var waiting = timeChange(previous.question().strip());
            if (waiting == null || !waiting.needsPeriod() || waiting.time() == null) return null;
            var time = LocalTime.parse(waiting.time());
            int hour = LocalAiBooking.hourForPeriod(time.getHour(), period.group(1));
            return new TimeChange(null, time.withHour(hour).toString(), false);
        }
        return timeChange(question);
    }

    private static TimeChange timeChange(String question) {
        String[] alternatives = TIME_ALTERNATIVE.split(question, 2);
        var selected = FOLLOWUP_TIME.matcher(alternatives[alternatives.length - 1].strip());
        if (!selected.matches()) return null;
        String date = selected.group("date");
        if (alternatives.length == 2) {
            var replaced = FOLLOWUP_TIME.matcher(alternatives[0].strip());
            if (!replaced.matches()) return null;
            if (date == null) date = replaced.group("date");
        }
        int hour = Integer.parseInt(selected.group("hour"));
        boolean needsPeriod = hour >= 1 && hour <= 12 && selected.group("period") == null && selected.group("colonMinute") == null;
        return new TimeChange(relativeDate(date), LocalAiBooking.timeOf(selected), needsPeriod);
    }

    static TurnResult clarifyPeriod(LocalAiSearchContext prior, String date) {
        return withWindow(availabilityArgs("@selected", date, null, true), prior, window -> {
            if (window.date() == null) return TurnResult.note("예약할 날짜를 다시 알려주세요.");
            // 짧은 오전·오후 응답에서도 이번에 요청한 날짜와 기존 가게·인원을 이어받는다.
            var context = new LocalAiSearchContext(prior.storePublicId(), prior.keyword(), prior.region(),
                    window.date().toString(), window.guests(), null, null);
            return TurnResult.note(PERIOD_QUESTION).withSearchContext(context);
        });
    }

    static boolean hasAvailabilitySelection(Turn turn) {
        var prior = turn.searchContext();
        var previous = turn.previous();
        if (prior == null || prior.storePublicId() == null || prior.date() == null || previous == null || !previous.availabilityLookup()) return false;
        // 브라우저의 조회 표시는 선택 힌트다. 공개 가게와 잔여 자리는 MCP에서 다시 확인한다.
        String suffix = " · " + prior.storePublicId();
        return previous.answer().lines().map(String::strip)
                .anyMatch(line -> line.endsWith(suffix) && !line.substring(0, line.length() - suffix.length()).isBlank());
    }

    static String namedPreviousResult(Turn turn) {
        if (turn.searchContext() == null || turn.searchContext().storePublicId() != null || turn.previous() == null) return null;
        String question = turn.question().strip();
        var matching = turn.previous().answer().lines().map(String::strip)
                .filter(line -> line.lastIndexOf(" · ") > 0)
                .filter(line -> question.equalsIgnoreCase(line.substring(0, line.lastIndexOf(" · "))))
                .map(line -> PublicId.path("", line.substring(line.lastIndexOf(" · ") + 3)))
                .filter(java.util.Objects::nonNull).distinct().limit(2).toList();
        return matching.size() == 1 ? matching.getFirst() : null;
    }

    static Map<String, Object> availabilityArgs(String store, String date, Integer guests, boolean reuseConditions) {
        return availabilityArgs(store, date, guests, null, reuseConditions);
    }

    static Map<String, Object> availabilityArgs(String store, String date, Integer guests, String time, boolean reuseConditions) {
        var args = new HashMap<String, Object>();
        args.put("store", store);
        args.put("guests", guests);
        args.put("date", date);
        args.put("fromTime", time);
        args.put("untilTime", time);
        args.put("period", null);
        args.put("reuseConditions", reuseConditions);
        return args;
    }

    static Map<String, Object> preserveExactTime(String question, Map<String, Object> args) {
        String from = field(args, "fromTime", null);
        String until = field(args, "untilTime", null);
        if ((from == null) == (until == null) || args.get("period") != null || TIME_RANGE.matcher(question).find()) return args;
        var clock = STATED_TIME.matcher(question);
        if (!clock.find() || TIME_BOUND.matcher(question.substring(clock.end())).find()) return args;
        int hour = Integer.parseInt(clock.group("hour"));
        if (hour >= 1 && hour <= 12 && clock.group("period") == null && clock.group("colonMinute") == null) return args;
        String exact = LocalAiBooking.timeOf(clock);
        if (exact == null || !(exact.equals(from) || exact.equals(until)) || clock.find()) return args;
        // 한 시각을 물은 경우 모델이 생략한 경계를 채워 다른 시간의 자리를 섞지 않는다.
        var resolved = new LinkedHashMap<>(args);
        resolved.put(from == null ? "fromTime" : "untilTime", exact);
        return resolved;
    }

    static NamedBooking namedBooking(String question) {
        var named = NAMED_BOOKING.matcher(question.strip());
        if (!named.matches()) return null;
        String store = named.group(2).strip();
        String clause = named.group(3);
        String day = relativeDate(named.group(1));
        var embeddedDay = BOOKING_DAY_IN_CLAUSE.matcher(clause);
        if (embeddedDay.find()) {
            String mentionedDay = relativeDate(embeddedDay.group(1));
            if (day != null && !day.equals(mentionedDay)) return new NamedBooking(store, null, false);
            day = mentionedDay;
            clause = (clause.substring(0, embeddedDay.start()) + " " + clause.substring(embeddedDay.end())).strip();
            if (embeddedDay.find()) return new NamedBooking(store, null, false);
        }
        boolean direct = BOOKING_AVAILABILITY.matcher(BOOKING_REQUEST.matcher(clause).replaceFirst("")).matches();
        return new NamedBooking(store, day, direct);
    }

    static DirectLookup directLookup(Turn turn, NamedBooking named) {
        String question = turn.question().strip();
        var prior = turn.searchContext();
        if (named != null && named.direct()) {
            return new DirectLookup(named.store(), named.date(), named.date() == null && prior != null && prior.date() != null, false);
        }
        if (prior == null) return null;
        var change = CHANGE_STORE.matcher(question);
        if (change.matches()) return new DirectLookup(change.group(1).strip(), null, true, false);
        var other = OTHER_STORE.matcher(question);
        if (prior.date() != null && other.matches()) return new DirectLookup(other.group(1).strip(), null, true, false);
        if (prior.storePublicId() == null) return null;
        var koreanDate = KOREAN_DATE.matcher(question);
        if (koreanDate.matches()) return new DirectLookup("@selected", "%s-%02d-%02d".formatted(koreanDate.group(1),
                Integer.parseInt(koreanDate.group(2)), Integer.parseInt(koreanDate.group(3))), true, false);
        var date = SIMPLE_DATE.matcher(question);
        if (date.matches()) return new DirectLookup("@selected", relativeDate(date.group(1)), true, false);
        if (CONFIRM_STORE.matcher(question).matches()) return new DirectLookup("@selected", null, true, false);
        if (COMPLETION.matcher(question).matches()) return new DirectLookup("@selected", null, true, true);
        return null;
    }

    static String relativeDate(String date) {
        return switch (date) {
            case "오늘", "지금" -> "today";
            case "내일" -> "tomorrow";
            case "모레" -> "day_after_tomorrow";
            case null, default -> date;
        };
    }

    record Window(LocalDate date, Integer guests, String fromTime, String untilTime) {
        boolean hasTime() { return fromTime != null || untilTime != null; }
        int partySize() { return guests == null ? 1 : guests; }
        boolean includes(String time) {
            return (fromTime == null || time.compareTo(fromTime) >= 0) && (untilTime == null || time.compareTo(untilTime) <= 0);
        }
        String label() {
            String range = fromTime == null ? untilTime == null ? "" : " · " + untilTime + "까지"
                    : untilTime == null ? " · " + fromTime + "부터"
                    : fromTime.equals(untilTime) ? " · " + fromTime : " · " + fromTime + "–" + untilTime;
            return date + " · " + partySize() + (guests == null ? "명 기준" : "명") + range;
        }
        LocalAiSearchContext context(String id, String keyword, String region) {
            return new LocalAiSearchContext(id, keyword, region, date == null ? null : date.toString(), guests, fromTime, untilTime);
        }
    }

    static TurnResult withWindow(Map<String, Object> args, LocalAiSearchContext prior, Function<Window, TurnResult> action) {
        LocalDate today = ServiceTime.today();
        String requested = field(args, "date", prior == null ? null : prior.date());
        LocalDate date;
        try {
            date = switch (requested) {
                case null -> null;
                case "today" -> today;
                case "tomorrow" -> today.plusDays(1);
                case "day_after_tomorrow" -> today.plusDays(2);
                default -> LocalDate.parse(requested);
            };
        } catch (DateTimeParseException invalid) {
            return TurnResult.note("예약하려는 날짜를 다시 알려주세요.");
        }
        if (date != null && date.isBefore(today)) {
            if (args.get("date") != null) return TurnResult.note("오늘 이후의 날짜를 알려주세요.");
            date = null;
        }
        Number guests = args.get("guests") instanceof Number n ? n : prior == null ? null : prior.guests();
        if (guests != null && (guests.doubleValue() < 1 || guests.doubleValue() > MAX_GUESTS)) {
            return TurnResult.note("앱에서 한 번에 예약할 수 있는 인원은 1~20명이에요. 인원을 다시 알려주세요.");
        }
        String period = (String) args.get("period");
        String start = field(args, "fromTime", "evening".equals(period) ? "18:00" : period == null && prior != null ? prior.fromTime() : null);
        String end = field(args, "untilTime", "evening".equals(period) ? "21:00" : period == null && prior != null ? prior.untilTime() : null);
        if (start != null && end != null && start.compareTo(end) > 0) return TurnResult.note("같은 날짜 안에서 시작 시각과 종료 시각을 순서대로 알려주세요.");
        return action.apply(new Window(date, guests == null ? null : guests.intValue(), start, end));
    }

    private static String field(Map<String, Object> args, String name, String fallback) {
        return args.get(name) instanceof String value && !value.isBlank() ? value.strip() : fallback;
    }

    static TurnResult search(StoreService stores, ReservationService reservations, Map<String, Object> args, LocalAiSearchContext previous,
            LocalAiMcp.Work work) {
        var prior = Boolean.TRUE.equals(args.get("reuseConditions")) ? previous : null;
        String keyword = field(args, "keyword", prior == null ? null : prior.keyword());
        String region = field(args, "region", prior == null ? null : prior.region());
        return withWindow(args, prior, window -> {
            if (keyword == null && region == null && window.date() == null) {
                return TurnResult.note("언제 방문하고 싶으세요? 날짜에 맞춰 예약 가능한 곳을 찾아볼게요.")
                        .withSearchContext(window.context(null, null, null));
            }
            work.start(LocalAiMcp.AVAILABLE_STORES);
            var candidates = stores.searchStoresPaged(new StoreService.SearchScope(null, null, region), keyword, "rating", 0, MAX_CANDIDATES, null, null);
            int checked = Math.min(MAX_CANDIDATES, candidates.getNumberOfElements());
            var listed = candidates.getContent().stream().limit(MAX_CANDIDATES)
                    .filter(store -> store.getId() != null && PublicId.path("", store.getPublicId()) != null).toList();
            var context = window.context(null, keyword, region);
            if (listed.isEmpty()) return TurnResult.note("검색 조건에 맞는 공개 가게를 확인하지 못했어요.").withSearchContext(context);
            if (candidates.getTotalElements() == 1) {
                var store = listed.getFirst();
                try {
                    return single(store, reservations, window, work).withSearchContext(window.context(store.getPublicId(), keyword, region));
                } catch (ReservationException removed) {
                    if (removed.getStatus() != HttpStatus.NOT_FOUND) throw removed;
                    return TurnResult.note("가게의 공개 정보를 다시 확인할 수 없어요.").withSearchContext(context);
                }
            }
            if (window.date() == null) {
                String message = "가게가 여러 곳 나와요. 주소를 보고 가게를 고른 뒤 " + missingDate(window);
                return new TurnResult(true, listed.stream().map(StoreMatch::from).toList(), List.of(), message).withSearchContext(context);
            }
            var options = checkDates(listed, reservations, window, work);
            if (options.isEmpty()) return TurnResult.note("가게의 공개 정보를 다시 확인할 수 없어요.").withSearchContext(context);
            var matches = options.stream().filter(item -> item.availability().available()).toList();
            String message = window.label() + "\n" + (matches.isEmpty() ? "이 조건으로 예약할 수 있는 시간이 없어요."
                    : "이 조건으로 예약할 수 있는 가게 " + matches.size() + "곳을 찾았어요.");
            if (matches.size() == 1) {
                var match = matches.getFirst();
                message = match.name() + " · " + window.label() + "\n" + availableTimes(match.availability());
                context = window.context(match.publicId(), keyword, region);
            }
            if (candidates.getTotalElements() > checked) message += " 공개 가게 검색 결과의 첫 " + checked + "곳까지 확인했어요.";
            if (options.size() < checked) message += " 일부 가게는 공개 정보를 확인할 수 없었어요.";
            if (matches.isEmpty()) message += tomorrowHint(listed, reservations, window, work);
            return new TurnResult(false, matches.isEmpty() ? options : matches, List.of(), message).withSearchContext(context);
        });
    }

    static TurnResult single(StoreResponse store, ReservationService reservations, Window window, LocalAiMcp.Work work) {
        String name = store.getName();
        if (Boolean.FALSE.equals(store.getReservationEnabled())) {
            return new TurnResult(false, List.of(StoreMatch.from(store)), List.of(), name + " 가게는 현재 예약을 받지 않아요.");
        }
        if (window.date() == null) {
            return new TurnResult(true, List.of(StoreMatch.from(store)), List.of(), name + " 가게를 찾았어요. " + missingDate(window));
        }
        var available = slots(store, reservations, window, work);
        String details;
        if (!available.available()) details = available.notice() + tomorrowHint(List.of(store), reservations, window, work);
        else details = availableTimes(available);
        return new TurnResult(false, List.of(StoreMatch.from(store, available)), List.of(), name + " · " + window.label() + "\n" + details);
    }

    private static String availableTimes(StoreAvailability availability) {
        if (availability.dayBooking()) return "이 날짜에 예약할 수 있어요.";
        String details = "예약 가능 시간은 " + String.join(", ", availability.times()) + "예요.";
        if (availability.totalTimes() > MAX_DISPLAY_TIMES) details += " 전체 " + availability.totalTimes()
                + "개 중 이른 " + MAX_DISPLAY_TIMES + "개를 표시했어요.";
        return details;
    }

    private static String missingDate(Window window) {
        return window.guests() == null ? "예약할 날짜와 인원을 알려주세요." : "예약할 날짜를 알려주세요.";
    }

    private static List<StoreMatch> checkDates(List<StoreResponse> stores, ReservationService reservations, Window window, LocalAiMcp.Work work) {
        var options = new ArrayList<StoreMatch>();
        for (var store : stores) {
            try {
                options.add(StoreMatch.from(store, slots(store, reservations, window, work)));
            } catch (ReservationException removed) {
                if (removed.getStatus() != HttpStatus.NOT_FOUND) throw removed;
            }
        }
        return options;
    }

    private static String tomorrowHint(List<StoreResponse> stores, ReservationService reservations, Window window, LocalAiMcp.Work work) {
        if (!ServiceTime.today().equals(window.date())) return "";
        var next = new Window(window.date().plusDays(1), window.guests(), window.fromTime(), window.untilTime());
        var alternatives = checkDates(stores, reservations, next, work).stream()
                .filter(item -> item.availability().available()).toList();
        if (alternatives.isEmpty()) return "";
        var message = new StringBuilder("\n내일(" + next.date() + ") 같은 조건으로 예약할 수 있어요.");
        for (var item : alternatives) {
            var available = item.availability();
            var times = available.times().stream().limit(3).toList();
            message.append("\n").append(item.name()).append(" · ")
                    .append(available.dayBooking() ? "날짜 예약 가능" : String.join(", ", times));
            if (!available.dayBooking() && available.totalTimes() > times.size()) {
                message.append(" 외 ").append(available.totalTimes() - times.size()).append("개");
            }
        }
        return message.toString();
    }

    private static StoreAvailability slots(StoreResponse store, ReservationService reservations, Window window, LocalAiMcp.Work work) {
        boolean day = "DAY".equals(store.getBookingType());
        String notice = null;
        List<String> times = List.of();
        if (Boolean.FALSE.equals(store.getReservationEnabled())) notice = "현재 예약을 받지 않아요.";
        else if (day && window.hasTime()) notice = "날짜 단위로 예약하는 가게예요.";
        else {
            work.start(LocalAiMcp.AVAILABILITY);
            var slots = reservations.getAvailability(store.getId(), window.date());
            var requested = slots.stream().filter(slot -> window.includes(slot.getTime())).toList();
            times = requested.stream().filter(SlotAvailabilityResponse::isAvailable)
                    .filter(slot -> slot.getRemainingCapacity() == null || slot.getRemainingCapacity() >= window.partySize())
                    .map(SlotAvailabilityResponse::getTime).distinct().sorted().toList();
            if (slots.isEmpty()) notice = "이 날짜에 예약할 수 있는 시간이 없어요.";
            else if (requested.isEmpty()) notice = "요청한 시간대에 예약 시간이 없어요.";
            else if (times.isEmpty()) notice = "이 시간대에 " + window.partySize() + "명이 예약할 자리가 없어요.";
        }
        return new StoreAvailability(window.date().toString(), window.partySize(), window.fromTime(), window.untilTime(), day, !times.isEmpty(),
                day ? List.of() : times.stream().limit(MAX_DISPLAY_TIMES).toList(), day && !times.isEmpty() ? 1 : times.size(), notice);
    }
}
