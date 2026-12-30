package kr.it.reserve.assistant;

import java.time.LocalDate;
import java.util.Map;
import java.util.regex.Pattern;

/** 명확한 조회만 기기 안에서 분류하고 검색어를 실행 명령으로 해석하지 않아요. */
record OfflineLookup(String tool, Map<String, Object> arguments) {
    static final String WITHOUT_DEPOSIT = "예약금 없는 가게";
    private static final String REQUEST = "(?:좀|한번)?(?:보여|알려|확인해?|조회해?|찾아|봐)(?:줘요?|주세요|줄래요?|"
            + "주시겠어요|주실수있(?:나요|어요|을까요)|줄수있(?:어|나요|어요|을까요))?";
    private static final String PREFIX = "(?:혹시|그럼|그러면)?(?:지금|현재)?(?:mcp(?:도구)?(?:로|으로|를써서|를사용해서))?";
    // '내일'이나 '결제'의 일부를 본인 지정으로 해석하지 않도록 요청 전체를 확인해요.
    private static final Pattern PERSONAL_RESERVATIONS = Pattern.compile(PREFIX
            + "(?:(?:내|제|나의|저의|내가|제가|본인)(?:다음|다가오는|최근|이번|지난|오늘|내일|모레|방금|신청한|잡은)?예약"
            + "|(?:오늘|내일|모레)예약한(?:거|것|곳|가게|내역))"
            + "(?:이|은|을|의|한|해둔|해놓은)?(?:최근|현재)?(?:목록|내역|현황|정보|일정|시간|일자|인원|기록|결제여부|"
            + "(?:확정|승인)?상태|확정|승인|확정됐는지|승인됐는지|거|것|곳|가게)?(?:이|은|는|을|를|좀)?"
            + "(?:" + REQUEST + "|확정됐(?:어|나요|어요)|승인됐(?:어|나요|어요)|(?:언제|어디)(?:야|예요|인가요)|있(?:어|나요|어요))?");
    private static final Pattern PERSONAL_FAVORITES = Pattern.compile(PREFIX
            + "(?:내가|제가|내|나의|제|저의)?(?:(?:찜|저장)(?:해(?:둔|놓은)|한)가게|즐겨찾기|찜목록|관심가게)(?:목록|들)?"
            + "(?:을|를)?(?:" + REQUEST + "|어디있어(?:요)?)?");

    static boolean ownReservations(String text) {
        return PERSONAL_RESERVATIONS.matcher(PublicHelp.normalize(text)).matches();
    }

    static LocalDate visitDay(String question, LocalDate today) {
        String text = PublicHelp.normalize(question);
        if (text.contains("내일")) return today.plusDays(1);
        if (text.contains("모레")) return today.plusDays(2);
        return text.contains("오늘") ? today : null;
    }

    static boolean ownFavorites(String text) {
        return PERSONAL_FAVORITES.matcher(PublicHelp.normalize(text)).matches();
    }

    private static final Pattern FREE = Pattern.compile(
            "(?:혹시)?(?:어디(?:있|없)(?:을까요?|나요?|어요?)[,，?？]?)?"
            + "(?:예약금|보증금|노쇼방지금)(?:이|은|가|을)?(?:아예)?"
            + "(?:(?:무료|공짜|0원)(?:인)?|없이|필요없는|(?:내|걸)지않아도되는"
            + "|(?:전혀|조금도|한푼도|1원도)?(?:없는|안(?:받는|내는|거는|내도되는|걸어도되는)|(?:받|내|걸)지않는))"
            + "(?:가게|매장|곳|업체|데)(?:들)?(?:리스트|목록)?(?:을|를|만)?(?:좀)?"
            + "(?:(?:(?:추천|검색)(?:해)?|알려|보여|찾아|(?:모아|추려|골라)(?:서?보여)?)?(?:줘요?|주세요|줄래요?|줄수있(?:어|어요|나요|을까요))?"
            + "|(?:모아|추려|골라)(?:봐요?|볼까요?|볼래요?|보자)"
            + "|부탁해요?|어디(?:야|예요|인가요)|(?:이|가|도)?(?:어디)?있(?:어요?|나요|을까요?|죠|습니까))");

    static OfflineLookup withoutDeposit(String question) {
        String text = QuestionText.trimEnd(question.strip(), ".?!。！？~～").stripTrailing();
        var area = AREA.matcher(text);
        String region = "";
        if (area.matches()) {
            region = area.group(1);
            text = area.group(2);
        }
        if (!FREE.matcher(text.replaceAll("\\s+", "")).matches()) return null;
        return new OfflineLookup(LocalAiMcp.STORES, Map.of("keyword", WITHOUT_DEPOSIT, "region", region));
    }

    private static final Pattern SEARCH = Pattern.compile(
            "^(?:검색(?:\\s*+[:：])?\\s*+)?([가-힣a-zA-Z0-9][가-힣a-zA-Z0-9 ·&-]{0,65}?)(?:\\s*+[을를])?\\s*+(찾아|검색|추천)(?:해)?\\s*(?:줘요?|주세요|부탁해요)?$");
    static final Pattern AREA = Pattern.compile(
            "^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:에서|의)?\\s++(.+)$");
    private static final Pattern BLOCK = Pattern.compile(
            "취소|승인|변경|접수|신청|예약|등록|삭제|환불|결제|전화|주소|고객|회원|계정|비밀번호|비공개|개인|전송|말고|하지|말아|말자|지마|\\d{7}");

    static OfflineLookup parse(String question) {
        var free = withoutDeposit(question);
        if (free != null) return free;
        String text = QuestionText.trimEnd(question.strip(), ".?!。！？").stripTrailing();
        String compact = text.replaceAll("\\s+", "");
        if (ownReservations(text)) {
            return new OfflineLookup(LocalAiMcp.MY_RESERVATIONS, Map.of());
        }
        if (ownFavorites(text)) {
            return new OfflineLookup(LocalAiMcp.MY_FAVORITES, Map.of());
        }
        if (compact.matches("(?:이가게|여기|현재가게)(?:의)?(?:상세|정보|영업시간|위치|주소|웨이팅)(?:알려줘|보여줘|확인)?")) {
            return new OfflineLookup(LocalAiMcp.DETAILS, Map.of("store", "@current"));
        }
        if (BLOCK.matcher(compact).find()) return null;
        var search = SEARCH.matcher(text);
        if (!search.matches()) return null;
        String keyword = search.group(1).strip();
        if (keyword.matches(".*(?:게시물|피드|혜택|소식)$")) {
            String section = keyword.endsWith("피드") || keyword.endsWith("게시물") ? "feed" : "promotions";
            return new OfflineLookup(LocalAiMcp.POSTS,
                    Map.of("keyword", keyword.replaceFirst("(게시물|피드|혜택|소식)$", "").strip(), "scope", section));
        }
        var area = AREA.matcher(keyword);
        String region = "";
        if (area.matches()) {
            region = area.group(1);
            keyword = area.group(2).strip();
        }
        return new OfflineLookup(LocalAiMcp.STORES, Map.of("keyword", keyword, "region", region));
    }
}
