package kr.it.reserve.chat.service;

import java.util.Set;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

record StoreFaqConditions(Set<String> quantities) {
    private static final Pattern QUANTITY = Pattern.compile(
            "(?:(?<![\\p{L}\\p{N}])|(?<=주차|인원|영업))(?:(오전|오후|새벽|낮|저녁|밤)\\s*)?"
                    + "([0-9]{1,3}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*"
                    + "(시간|분|명|인(?=\\s|[?？.,·]|이상|이하|까지|당|용|$)|대|석|시(?=\\s|[?？.,·]|에|부터|까지|$))"
                    + "(?![0-9a-z])");
    private static final Pattern PRIVATE_CONTEXT = Pattern.compile(
            "(예약|주문|결제|환불|인증|접수|고객|회원|카드|계좌|전화|휴대폰|핸드폰)(번호|내역|건)|"
                    + "연락처|주민등록|https?://|www\\.");
    private static final Pattern DETAIL = Pattern.compile("무료|유료|요금|할인|주말|평일|공휴일|주차|영업|입장|인원");
    private static final Pattern QUALIFIER = Pattern.compile("무료|유료|할인|주말|평일|공휴일");
    private static final Pattern PRICE_QUESTION = Pattern.compile("얼마|요금|가격|비용|주차비|주차료|입장료|수수료|돈(?:이|을)?\\s*(?:드|들|받)");
    private static final Pattern PRICE_EVIDENCE = Pattern.compile("무료|공짜|[0-9][0-9,.]*\\s*원");
    private static final Pattern ACCESS_CODE = Pattern.compile("비밀\\s*번호|비번|접속\\s*코드");
    private static final Pattern VALET = Pattern.compile("발레|발렛|대리\\s*주차|주차\\s*대행");
    private static final Pattern RENTAL_OBJECT = Pattern.compile("(?<![가-힣])([가-힣]{2,}?)(?:(?:을|를)\\s+빌[리릴려]|(?:을|를|도)?\\s+대여)");
    private static final Pattern BORROWED_OBJECT = Pattern.compile("빌(?:리는|릴)\\s+([가-힣]{2,}?)(?:은|는|이|가|을|를|도)?(?=\\s|[?？.,!]|$)");
    private static final Pattern FORGOT_ITEM = Pattern.compile("(?<![가-힣])깜빡\\s*했는데[,，]?\\s*(?=빌[리릴려]|대여)");
    private static final Pattern COURSE_SUBJECT = Pattern.compile("(?<![가-힣])([가-힣]{2,})\\s+(?:수업|강좌|클래스)");
    private static final Set<String> GENERAL_COURSE_WORDS = Set.of("처음", "이번", "다음", "다른", "해당", "당일", "우리", "보통");
    private static final Pattern SCHEDULE = Pattern.compile("시간표|일정표");
    private static final Pattern SCHEDULE_EVIDENCE = Pattern.compile("시간표|일정표|[0-9]{1,2}(?::[0-9]{2}|\\s*시)");
    private static final Pattern CHILD = Pattern.compile("어린이|아이|아기|유아|영아|미성년");
    private static final Pattern DOG = Pattern.compile("반려견|강아지|소형견|중형견|대형견|애견");
    private static final Pattern CAT = Pattern.compile("반려묘|고양이");

    static boolean containsPrivateContext(String normalized) {
        return PRIVATE_CONTEXT.matcher(normalized.replaceAll("\\s+", "")).find();
    }

    static String withoutQuantities(String normalized) {
        return QUANTITY.matcher(normalized).replaceAll(" ");
    }

    static String forManualReview(String normalized) {
        return withoutQuantities(FORGOT_ITEM.matcher(normalized).replaceAll(""));
    }

    static StoreFaqConditions from(String normalized) {
        return new StoreFaqConditions(QUANTITY.matcher(normalized).results()
                .map(StoreFaqConditions::quantity).collect(Collectors.toUnmodifiableSet()));
    }

    boolean isEmpty() {
        return quantities.isEmpty();
    }

    boolean isSupportedBy(String question, String source) {
        return isEmpty() || from(source).quantities.containsAll(quantities)
                && supportsDetails(question, source);
    }

    static boolean supportsDetails(String question, String source) {
        return DETAIL.matcher(question).results().map(MatchResult::group).allMatch(source::contains);
    }

    static boolean supportsSemanticDetails(String question, String source) {
        return QUALIFIER.matcher(question).results().map(MatchResult::group).allMatch(source::contains)
                && (!PRICE_QUESTION.matcher(question).find() || PRICE_EVIDENCE.matcher(source).find())
                && (!ACCESS_CODE.matcher(question).find() || ACCESS_CODE.matcher(source).find())
                && (!VALET.matcher(question).find() || VALET.matcher(source).find())
                && RENTAL_OBJECT.matcher(FORGOT_ITEM.matcher(question).replaceAll("")).results()
                        .map(match -> match.group(1)).allMatch(source::contains)
                && BORROWED_OBJECT.matcher(question).results().map(match -> match.group(1)).allMatch(source::contains)
                && COURSE_SUBJECT.matcher(question).results().map(match -> match.group(1))
                        .filter(word -> !GENERAL_COURSE_WORDS.contains(word)).allMatch(source::contains)
                && (!SCHEDULE.matcher(question).find() || SCHEDULE_EVIDENCE.matcher(source).find())
                && supportsParticipant(question, source, CHILD)
                && supportsParticipant(question, source, DOG)
                && supportsParticipant(question, source, CAT);
    }

    private static boolean supportsParticipant(String question, String source, Pattern participant) {
        return !participant.matcher(question).find() || participant.matcher(source).find();
    }

    private static String quantity(MatchResult match) {
        String amount = switch (match.group(2)) {
            case "한" -> "1";
            case "두" -> "2";
            case "세" -> "3";
            case "네" -> "4";
            case "다섯" -> "5";
            case "여섯" -> "6";
            case "일곱" -> "7";
            case "여덟" -> "8";
            case "아홉" -> "9";
            case "열" -> "10";
            default -> String.valueOf(Integer.parseInt(match.group(2)));
        };
        String unit = "인".equals(match.group(3)) ? "명" : match.group(3);
        return (match.group(1) == null ? "" : match.group(1)) + amount + unit;
    }
}
