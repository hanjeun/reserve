package kr.it.reserve.assistant;

import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.BookingDraft;
import static kr.it.reserve.assistant.LocalAiAssistantController.ReservationAction;
import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

final class LocalAiBooking {
    static final String CLOCK_TIME = "(?:(?<period>오전|오후)\\h*)?(?<hour>[0-9]{1,2})"
            + "(?::(?<colonMinute>[0-9]{2})|\\h*시(?:\\h*(?:(?<spokenMinute>[0-9]{1,2})\\h*분|(?<half>반)))?)";
    private static final String BOOKING_REQUEST = "예약(?:을)?\\h*(?:해\\h*(?:줘(?:요)?|주세요|줄\\h*수\\h*있(?:어요|어|나요|을까요))"
            + "|부탁(?:해요|해|드려요)|잡아\\h*(?:줘|주세요))\\h*[?？!.]*";
    private static final Pattern REQUEST = Pattern.compile(
            "(?:(?:그럼|그러면|네)\\h+)?" + CLOCK_TIME + "\\h*(?:으로|로|에)?\\h*" + BOOKING_REQUEST);
    private static final String KOREAN_DATE = "(?:(?<year>[0-9]{4})년\\h*)?(?<month>[0-9]{1,2})월\\h*(?<day>[0-9]{1,2})일";
    private static final Pattern NAMED_REQUEST = Pattern.compile("(?<store>[^\\v]{1,80}?)\\h+"
            + "(?<date>오늘|내일|모레|[0-9]{4}-[0-9]{2}-[0-9]{2}|" + KOREAN_DATE + ")(?:에)?\\h*"
            + CLOCK_TIME + "\\h*(?:으로|로|에)?\\h*(?:(?<guests>[0-9]{1,9})\\h*(?:명|인)\\h*)?" + BOOKING_REQUEST);
    private static final Pattern MANAGE = Pattern.compile("(?:(?<firstGuests>[0-9]{1,9})\\h*(?:명|인)(?:으로|로)\\h+"
            + "|내\\h+|(?<store>[\\p{L}\\p{N} ._-]{1,80}?)\\h+)?예약(?:을)?\\h*"
            + "(?:(?:" + CLOCK_TIME + "|(?<guests>[0-9]{1,9})\\h*(?:명|인))\\h*(?:으로|로)\\h*)?(?<verb>취소|변경|수정|바꿔)"
            + "\\h*(?:(?:해\\h*)?(?:줘(?:요)?|주세요)|해(?:요)?|하고\\h*싶어(?:요)?)?\\h*[?？!.]*");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final Duration DRAFT_LIFETIME = Duration.ofMinutes(10);

    private LocalAiBooking() {}

    static record RequestedTime(String value) {}
    record NamedRequest(String store, String date, String time, Integer guests) {}

    static RequestedTime requestedTime(String question) {
        var match = REQUEST.matcher(question.strip());
        return match.matches() ? new RequestedTime(timeOf(match)) : null;
    }

    static ReservationAction manage(String question) {
        var match = MANAGE.matcher(question.strip());
        if (!match.matches()) return null;
        boolean cancel = "취소".equals(match.group("verb"));
        String hour = match.group("hour");
        String count = match.group("guests");
        if (count == null) count = match.group("firstGuests");
        if (cancel && (hour != null || count != null)) return null;
        Integer guests = count == null ? null : Integer.valueOf(count);
        if (guests != null && (guests < 1 || guests > 20)) guests = null;
        String time = hour == null || (match.group("period") == null && match.group("colonMinute") == null && Integer.parseInt(hour) <= 12)
                ? null : timeOf(match);
        return new ReservationAction(cancel ? "CANCEL" : "UPDATE", match.group("store"), time, guests,
                Instant.now().plus(DRAFT_LIFETIME).toEpochMilli());
    }

    static NamedRequest namedRequest(String question, LocalDate today) {
        var match = NAMED_REQUEST.matcher(question.strip());
        if (!match.matches()) return null;
        String count = match.group("guests");
        return new NamedRequest(match.group("store").strip(), dateOf(match, today), timeOf(match),
                count == null ? null : Integer.valueOf(count));
    }

    private static String dateOf(Matcher match, LocalDate today) {
        if (match.group("month") == null) return LocalAiAvailability.relativeDate(match.group("date"));
        try {
            int year = match.group("year") == null ? today.getYear() : Integer.parseInt(match.group("year"));
            return LocalDate.of(year, Integer.parseInt(match.group("month")), Integer.parseInt(match.group("day"))).toString();
        } catch (DateTimeException invalid) {
            return null;
        }
    }

    static String timeOf(Matcher match) {
        String period = match.group("period");
        String minuteText = match.group("colonMinute") == null ? match.group("spokenMinute") : match.group("colonMinute");
        int hour = Integer.parseInt(match.group("hour"));
        int minute = match.group("half") != null ? 30 : minuteText == null ? 0 : Integer.parseInt(minuteText);
        if (minute > 59 || hour > 23 || period != null && (hour < 1 || hour > 12)) return null;
        if (period != null) hour = hourForPeriod(hour, period);
        return LocalTime.of(hour, minute).format(TIME);
    }

    static int hourForPeriod(int hour, String period) {
        return hour % 12 + ("오후".equals(period) ? 12 : 0);
    }

    static Map<String, Object> arguments(LocalAiSearchContext context, String time) {
        return LocalAiAvailability.availabilityArgs("@selected", context.date(), context.guests(), time, true);
    }

    static TurnResult prepare(TurnResult result, LocalAiSearchContext context, String time) {
        if (context == null || context.storePublicId() == null || result.stores().size() != 1) return result;
        var store = result.stores().getFirst();
        var slot = store.availability();
        if (!context.storePublicId().equals(store.publicId()) || slot == null || slot.dayBooking()
                || !slot.available() || !slot.times().contains(time)) return result.withSearchContext(context);
        var draft = new BookingDraft(store.publicId(), slot.date(), time, slot.guests(),
                Instant.now().plus(DRAFT_LIFETIME).toEpochMilli());
        return result.withSearchContext(context).withBookingDraft(draft)
                .withMessage("%s · %s %s · %d명\n예약 조건을 확인하고 신청할 수 있어요."
                        .formatted(store.name(), slot.date(), time, slot.guests()));
    }
}
