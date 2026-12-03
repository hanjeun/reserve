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

    static boolean containsPrivateContext(String normalized) {
        return PRIVATE_CONTEXT.matcher(normalized.replaceAll("\\s+", "")).find();
    }

    static String withoutQuantities(String normalized) {
        return QUANTITY.matcher(normalized).replaceAll(" ");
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
                && DETAIL.matcher(question).results().map(MatchResult::group).allMatch(source::contains);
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
