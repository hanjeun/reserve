package kr.it.reserve.assistant;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.regex.Pattern;

/** 명시한 날짜·인원·시각만 읽고 빠진 조건이나 서로 다른 두 값은 추측하지 않아요. */
record LocalAiBookingTerms(String store, String date, String time, Integer guests, boolean needsPeriod, String issue) {
    private static final List<String> NUMBERS = List.of("영", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟",
            "아홉", "열", "열한", "열두", "열세", "열네", "열다섯", "열여섯", "열일곱", "열여덟", "열아홉", "스무");
    private static final Pattern SPOKEN = Pattern.compile("(?<![가-힣])(" + String.join("|", NUMBERS)
            + ")\\h*(명|인|시)(?=$|\\h|[?？!.,]|이|은|는|으|로|에|반|예약|가능|[0-9])");
    private static final Pattern DATE = Pattern.compile("(?<![\\p{L}\\p{N}])(?<date>오늘|내일|모레|글피"
            + "|[0-9]{4}-[0-9]{2}-[0-9]{2}|(?:(?<year>[0-9]{4})년\\h*)?(?<month>[0-9]{1,2})월\\h*(?<day>[0-9]{1,2})일"
            + "|(?:(?<week>이번|다음|다다음)\\h*주\\h*)?(?<weekday>[월화수목금토일])요일)(?:에|으로|로)?"
            + "(?=$|\\h|[,0-9]|오전|오후|정오|자정)");
    private static final Pattern CLOCK = Pattern.compile("(?<![\\p{L}\\p{N}])" + LocalAiBooking.CLOCK_TIME + "\\h*(?:으로|로|에)?");
    private static final Pattern PARTY = Pattern.compile("(?<![\\p{L}\\p{N}])(?<count>[0-9]{1,9})\\h*(?:명|인)(?:으로|로|이요|요|은|는|이면|면)?");

    static String normalized(String question) {
        String text = question.strip().replaceFirst("^(?:그럼|그러면|네(?!\\h+(?:명|인|시))|혹시)[,，]?\\h+", "")
                .replaceAll("[,，]\\h*", " ").replaceAll("\\h+", " ")
                .replaceAll("(?<![가-힣])(?:오전|오후|아침|저녁|새벽|밤|낮)(?=[가-힣]+\\h*시)", "$0 ");
        return SPOKEN.matcher(text).replaceAll(m -> NUMBERS.indexOf(m.group(1)) + m.group(2))
                .replaceAll("(?<![가-힣])정오(?=\\h|에|로|$)", "12:00")
                .replaceAll("(?<![가-힣])자정(?=\\h|에|으|$)", "00:00")
                .replaceAll("(?<![가-힣])(?:아침|새벽)\\h*(?=[0-9])", "오전 ")
                .replaceAll("(?<![가-힣])(?:저녁|낮)\\h*(?=[0-9])", "오후 ")
                .replaceAll("(?<![가-힣])밤\\h*(?=(?:[1-9]|1[01])\\h*시)", "오후 ");
    }

    static LocalAiBookingTerms parse(String text, LocalDate today) {
        String date = null, time = null;
        boolean needsPeriod = false;
        Integer guests = null;
        var day = DATE.matcher(text);
        if (day.find()) {
            try {
                if (day.group("weekday") != null) {
                    DayOfWeek weekday = DayOfWeek.of("월화수목금토일".indexOf(day.group("weekday")) + 1);
                    String week = day.group("week");
                    date = (week == null ? today.with(TemporalAdjusters.nextOrSame(weekday))
                            : today.with(weekday).plusWeeks("이번".equals(week) ? 0 : "다음".equals(week) ? 1 : 2)).toString();
                } else if (day.group("month") != null) {
                    int year = day.group("year") == null ? today.getYear() : Integer.parseInt(day.group("year"));
                    date = LocalDate.of(year, Integer.parseInt(day.group("month")), Integer.parseInt(day.group("day"))).toString();
                } else {
                    date = switch (day.group("date")) {
                        case "오늘" -> today.toString();
                        case "내일" -> today.plusDays(1).toString();
                        case "모레" -> today.plusDays(2).toString();
                        case "글피" -> today.plusDays(3).toString();
                        default -> LocalDate.parse(day.group("date")).toString();
                    };
                }
            } catch (DateTimeException invalid) {
                return invalid("예약할 날짜를 다시 알려주세요.");
            }
            if (day.find()) return invalid("예약할 날짜를 하나만 알려주세요.");
            text = day.replaceFirst(" ");
        }
        var clock = CLOCK.matcher(text);
        if (clock.find()) {
            time = LocalAiBooking.timeOf(clock);
            if (time == null) return invalid("예약할 시각을 다시 알려주세요.");
            int hour = Integer.parseInt(clock.group("hour"));
            needsPeriod = hour >= 1 && hour <= 12 && clock.group("period") == null && clock.group("colonMinute") == null;
            if (clock.find()) return invalid("예약할 시각을 하나만 알려주세요.");
            text = clock.replaceFirst(" ");
        }
        var party = PARTY.matcher(text);
        if (party.find()) {
            guests = Integer.parseInt(party.group("count"));
            if (guests < 1 || guests > 20) return invalid("예약 인원을 1~20명 중에서 알려주세요.");
            if (party.find()) return invalid("예약할 인원을 한 번만 알려주세요.");
            text = party.replaceFirst(" ");
        }
        String store = text.strip().replaceAll("\\h+", " ");
        if (store.length() > 80 || store.contains("예약")) return invalid("가게와 예약 조건을 한 번에 하나씩 알려주세요.");
        return new LocalAiBookingTerms(store, date, time, guests, needsPeriod, null);
    }

    private static LocalAiBookingTerms invalid(String issue) {
        return new LocalAiBookingTerms("", null, null, null, false, issue);
    }
}
