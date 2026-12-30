package kr.it.reserve.chat.service;

import java.util.Set;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

record StoreFaqConditions(Set<String> quantities) {
    private static final Pattern QUANTITY = Pattern.compile(
            "(?:(?<![\\p{L}\\p{N}])|(?<=주차|인원|영업))(?:(오전|오후|새벽|낮|저녁|밤)\\s*)?"
                    + "([0-9]{1,3}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*"
                    + "(시간|분|명|개(?!월|인정보|인회원|발|장)|인(?=\\s|[?？.,·]|이상|이하|까지|당|용|$)|대|석|시(?=\\s|[?？.,·]|에|부터|까지|$))"
                    + "(?![0-9a-z])");
    private static final Pattern PRIVATE_CONTEXT = Pattern.compile(
            "(예약|주문|결제|환불|인증|접수|고객|회원|카드|계좌|전화|휴대폰|핸드폰)(번호|내역|건)|"
                    + "연락처|주민등록|https?://|www\\.");
    private static final Pattern DETAIL = Pattern.compile("무료|유료|요금|할인|주말|평일|공휴일|주차|영업|입장|인원");
    private static final Pattern QUALIFIER = Pattern.compile("무료|유료|할인|주말|평일|공휴일|충전|해외|국내");
    private static final String VENUE = "(?:지점|분점|가맹점|매장|업체|업소|가게|점포|센터|연습실|스튜디오|공방|지사|장소)";
    private static final Pattern VENUE_SCOPE = Pattern.compile(
            "(?:다른|타|각|모든|전국|전체|전)" + VENUE + "|" + VENUE + "(?:마다|별로|공통|전체)|다른곳|다른데도");
    private static final Pattern ITEM_COUNT = Pattern.compile("몇\\s*개(?!월)|개수|갯수|수량");
    private static final Pattern WEEKDAY = Pattern.compile("[월화수목금토일]요일");
    private static final Pattern PRICE_QUESTION = Pattern.compile(
            "얼마(?!나|\\s*(?:동안|걸))|얼마나\\s*(?:드|들|내|받)|요금|가격|비용|주차비|주차료|입장료|수수료|대여료|배송비|돈(?:이|을)?\\s*(?:드|들|받)");
    private static final Pattern PRICE_EVIDENCE = Pattern.compile("무료|공짜|[0-9][0-9,.]*\\s*원");
    private static final Pattern DURATION_QUESTION = Pattern.compile(
            "몇\\s*(?:시간|분)|얼마\\s*(?:동안|걸)|얼마나\\s*(?:오래|걸|소요|기다)|시간[은는이가]?\\s*얼마나");
    private static final Pattern DURATION_EVIDENCE = Pattern.compile("종일|무제한|시간\\s*제한이?\\s*없");
    private static final Pattern CLOCK_QUESTION = Pattern.compile("몇\\s*시(?!간)");
    private static final Pattern CLOCK_EVIDENCE = Pattern.compile("[0-9]{1,2}:[0-9]{2}|정오|자정|24\\s*시간\\s*영업");
    private static final Pattern DELIVERY = Pattern.compile("배송|택배|발송");
    private static final Pattern PICKUP = Pattern.compile("수령|받으러|찾으러|픽업");
    private static final Pattern PICKUP_EVIDENCE = Pattern.compile("수령|픽업|직접\\s*받|찾아가|찾아오|찾으러");
    private static final Pattern ACCESS_CODE = Pattern.compile("비밀\\s*번호|비번|접속\\s*코드");
    private static final Pattern VALET = Pattern.compile("발레|발렛|대리\\s*주차|주차\\s*대행");
    private static final Pattern RENTAL_OBJECT = Pattern.compile("(?<![가-힣])([가-힣]{2,}?)(?:[을를도은는]\\s+빌[리릴려]|[을를도]?\\s+대여)");
    private static final Pattern BORROWED_OBJECT = Pattern.compile("빌(?:리는|릴)\\s+([가-힣]{2,}?)(?:은|는|이|가|을|를|도)?(?=\\s|[?？.,!]|$)");
    private static final Pattern FORGOT_ITEM = Pattern.compile("(?<![가-힣])깜빡\\s*했는데[,，]?\\s*(?=빌[리릴려]|대여)");
    private static final Pattern COURSE_SUBJECT = Pattern.compile("(?<![가-힣])([가-힣]{2,})\\s+(?:수업|강좌|클래스)");
    private static final Pattern COURSE_MATERIALS = Pattern.compile(
            "(?:첫|처음|이번)?(?:도예|도자기)(?:강좌|수업|클래스|체험)(?:에|때|에는|에서)?"
            + "(?:준비물|(?:가져갈|챙길|준비할|가져가야할|챙겨야할)(?:물품|물건|준비물|도구|것))"
            + "(?:은|는|이|가|을|를)?(?:좀)?(?:뭐예요|무엇인가요|있나요|알려줘요?|알려주세요|궁금해요|요)?");
    private static final Pattern WORK_PICKUP = Pattern.compile(
            "(?:제가|내가|저희가)?(?:직접)?(?:만든|빚은|제작한|구운)(도자기|그릇|접시|작품)(?:을|은|는)?"
            + "(?:(?:받는|찾는|찾아가는|수령하는|수령)(?:방법|절차)(?:은|는|가|이|을|를)?"
            + "(?:어떻게(?:되죠|되나요|돼요)|알려주세요|궁금해요|뭐예요|요)?"
            + "|(?:어떻게|어디서|어디에서)(?:받나요|받아요|찾나요|찾아가나요|수령하나요))");
    private static final Pattern MATERIAL_EVIDENCE = Pattern.compile("준비물|챙길|지참|(?:도구|앞치마).{0,12}(?:준비|제공)");
    private static final Pattern WORKSHOP = Pattern.compile("도예|도자기|작품|공방|수업");
    private static final Pattern WORKSHOP_TOPIC = Pattern.compile("준비물|물품|수령|받는|챙길|가져갈");
    private static final Pattern PERSONAL_ACTION = Pattern.compile("계정|주문|회원|결제|환불|개인정보|취소|확정|예약(?:접수|신청|해|변경|승인)");
    private static final Pattern OTHER_REQUEST = Pattern.compile(
            "[?？].|그리고|또한|(?:준비물|수령|물품)(?:과|이랑|하고|도같이)");
    private static final Set<String> GENERAL_COURSE_WORDS = Set.of("처음", "이번", "다음", "다른", "해당", "당일", "우리", "보통");
    private static final Pattern SCHEDULE = Pattern.compile("시간표|일정표");
    private static final Pattern CHILD = Pattern.compile("어린이|아이|아기|유아|영아|미성년");
    private static final Pattern PET = Pattern.compile("반려동물|애완동물");
    private static final Pattern DOG = Pattern.compile("반려견|강아지|소형견|중형견|대형견|애견");
    private static final Pattern CAT = Pattern.compile("반려묘|고양이");

    static boolean containsPrivateContext(String normalized) {
        String compact = normalized.replaceAll("\\s+", "");
        return PRIVATE_CONTEXT.matcher(compact).find()
                || WORKSHOP.matcher(compact).find() && WORKSHOP_TOPIC.matcher(compact).find()
                && (PERSONAL_ACTION.matcher(compact).find() || OTHER_REQUEST.matcher(compact).find());
    }

    // 개인별 진행 상황은 추정하지 않고, 문장 전체가 일반 수업 안내일 때만 공개 주제를 만들어요.
    static Lesson lesson(String normalized) {
        String compact = normalized.replaceAll("\\s+", "").replaceFirst("[.?!]$", "");
        var materials = COURSE_MATERIALS.matcher(compact);
        if (materials.matches()) return new Lesson("도자기", false);
        var pickup = WORK_PICKUP.matcher(compact);
        return pickup.matches() ? new Lesson(pickup.group(1), true) : null;
    }

    record Lesson(String subject, boolean pickup) {
        String query() {
            return pickup ? subject + " 수령 방법" : subject + " 수업 준비물";
        }

        boolean supportedBy(String evidence) {
            return !PERSONAL_ACTION.matcher(evidence.replaceAll("\\s+", "")).find()
                    && (evidence.contains(subject) || subject.equals("도자기") && evidence.contains("도예"))
                    && (pickup ? PICKUP_EVIDENCE : MATERIAL_EVIDENCE).matcher(evidence).find();
        }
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
        // 현재 가게의 비품·정책을 다른 지점이나 업소에도 적용하려면 원문에 그 범위가 있어야 해요.
        var scope = VENUE_SCOPE.matcher(question.replace(" ", ""));
        while (scope.find()) {
            if (!source.replace(" ", "").contains(scope.group())) return false;
        }
        if (ITEM_COUNT.matcher(question).find() && from(source).quantities.stream().noneMatch(unit -> unit.endsWith("개"))) return false;
        return QUALIFIER.matcher(question).results().map(MatchResult::group).allMatch(source::contains)
                && WEEKDAY.matcher(question).results().map(MatchResult::group).allMatch(day -> source.contains(day)
                        || source.contains(day.equals("토요일") || day.equals("일요일") ? "주말" : "평일"))
                && supportsTimeAndPrice(question, source)
                && (!DELIVERY.matcher(question).find() || DELIVERY.matcher(source).find())
                && (!PICKUP.matcher(question).find() || PICKUP_EVIDENCE.matcher(source).find())
                && (!ACCESS_CODE.matcher(question).find() || ACCESS_CODE.matcher(source).find())
                && (!VALET.matcher(question).find() || VALET.matcher(source).find())
                && RENTAL_OBJECT.matcher(FORGOT_ITEM.matcher(question).replaceAll("")).results()
                        .map(match -> match.group(1)).allMatch(source::contains)
                && BORROWED_OBJECT.matcher(question).results().map(match -> match.group(1)).allMatch(source::contains)
                && COURSE_SUBJECT.matcher(question).results().map(match -> match.group(1))
                        .filter(word -> !GENERAL_COURSE_WORDS.contains(word)).allMatch(source::contains)
                && supportsParticipant(question, source, CHILD)
                && (!PET.matcher(question).find() || PET.matcher(source).find() || DOG.matcher(source).find() || CAT.matcher(source).find())
                && supportsParticipant(question, source, DOG)
                && supportsParticipant(question, source, CAT);
    }

    private static boolean supportsTimeAndPrice(String question, String source) {
        // 소요 시간과 시각은 서로의 근거로 쓸 수 없어요.
        boolean duration = DURATION_QUESTION.matcher(question).find();
        boolean price = PRICE_QUESTION.matcher(question).find() || !duration && question.contains("얼마나");
        if (price && !PRICE_EVIDENCE.matcher(source).find()) return false;
        boolean clock = CLOCK_QUESTION.matcher(question).find()
                || SCHEDULE.matcher(question).find() && !SCHEDULE.matcher(source).find();
        if (!duration && !clock) return true;
        var amounts = from(source).quantities;
        return (!duration || DURATION_EVIDENCE.matcher(source).find()
                || amounts.stream().anyMatch(value -> value.endsWith("시간") || value.endsWith("분")))
                && (!clock || CLOCK_EVIDENCE.matcher(source).find() || amounts.stream().anyMatch(value -> value.endsWith("시")));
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
