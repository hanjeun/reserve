package kr.it.reserve.assistant;

import kr.it.reserve.assistant.LocalAiAssistantController.PreviousTurn;
import kr.it.reserve.chat.service.ReplyDraftPolicy;

import java.text.Normalizer;
import java.util.Optional;
import java.util.regex.Pattern;

record PublicFaqQuery(String text, PublicHelp.Article direct, PublicHelp.Article topic, boolean searchable) {
    private static final PublicFaqQuery DECLINED = new PublicFaqQuery("", null, null, false);
    private static final Pattern PREFIX = Pattern.compile(
            "^(?:reserve|리저브)\\s*(?:앱\\s*|서비스\\s*)?(?:공개\\s*)?faq(?![a-z])\\s*[:：]?\\s*(.*)$",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern PRIVATE_INPUT = Pattern.compile("[@\\p{Cc}\\p{Cf}]|https?://|www\\.|연락처|주민등록|카드번호", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE_CONVERSATION = Pattern.compile(
            "(?:대화|채팅|메시지|메세지|쪽지)(?:방|내용|내역|기록|원문|미리보기)|(?:받은|보낸|나눈)(?:대화|채팅|메시지|메세지|쪽지)");
    private static final Pattern MULTIPLE = Pattern.compile("둘\\s*다|각각|(?:와|과|하고)\\s+.+모두|[?？]\\s*\\S");
    private static final Pattern REGISTRATION = Pattern.compile("입점(?!한|된|해있)|사업자(?:인증|심사)|점주(?:등록|심사)|(?:가게|매장|업체)(?:를|을)?등록");
    private static final Pattern FEE = Pattern.compile("(?:가입|등록|입점)(?:비(?!교)|료)|연회비|비용|수수료|무료|유료|얼마(?:예요|에요|인가요|죠)");
    private static final Pattern DURATION = Pattern.compile("며칠|당일|소요|기한|기간|얼마나걸|언제승인|걸려|걸리|이내");
    // 겹치는 어미는 기본 단위로 읽고 이미 읽은 구간을 다시 검사하지 않는다.
    private static final Pattern DETAIL_FOLLOWUP = Pattern.compile(
            "^(?:그럼|그러면|혹시)?(?:등록비|입점비|비용|수수료|무료|유료|심사|승인|기간|며칠|얼마)"
            + "(?:까지|기간|며칠|얼마|걸[려리]|인가요|예요|에요|[이가은는나요죠])*+$");
    private static final Pattern SPECIFIC_TERMS = Pattern.compile(
            "위약금|수수료|전액|입금일|영수증|삭제|수정|지우|기프트카드|상품권|현금|할부|무이자|계좌이체|"
            + "동영상|첨부|사업자등록|서류|비밀번호|홈페이지|식사시간|대기명단|당일승인|변경|바꾸|옮기|"
            + "적립|쿠폰|포인트|보상|할인|환불기간|환불일|몇명까지|최대인원|"
            + "심사기간|승인기간|처리기한|입점비|가입비|연회비|보장|자동환불|[0-9]+(?:만원|원|퍼센트|시간|일이내)");

    static Optional<PublicFaqQuery> parse(String input, PublicHelp help) {
        var match = PREFIX.matcher(Normalizer.normalize(input, Normalizer.Form.NFKC).strip());
        if (!match.matches()) return Optional.empty();
        String text = match.group(1).strip();
        if (text.isEmpty() || text.length() > 160 || PRIVATE_INPUT.matcher(text).find()
                || MULTIPLE.matcher(text).find()) {
            return Optional.of(DECLINED);
        }
        var exact = help.exactArticle(text);
        String normalized = PublicHelp.normalize(text);
        // '제가', '언제 예약' 등은 공개 제목·예문 전체와 일치하는 경우만 허용해요.
        if ((exact.isEmpty() || !help.isPublishedQuestion(normalized))
                && (PRIVATE_CONVERSATION.matcher(normalized).find() || ReplyDraftPolicy.needsManualReview(text)
                || LocalAiMemberTools.parse(text) != null
                || SupportTriage.requestsStaff(text) || SupportTriage.forLiveChat(text) != null)) {
            return Optional.of(DECLINED);
        }
        if (exact.isPresent()) return Optional.of(new PublicFaqQuery(text, exact.get(), exact.get(), true));

        var topics = help.matchingTopics(normalized);
        if (normalized.isEmpty() || topics.size() > 1) return Optional.of(DECLINED);
        var topic = topics.isEmpty() ? null : topics.getFirst();
        var candidates = topic == null ? help.articles() : topics;
        if (candidates.stream().noneMatch(article -> coversDetails(normalized, article))) return Optional.of(DECLINED);
        boolean exactKeyword = topic != null && topic.keywords().stream().map(PublicHelp::normalize).anyMatch(normalized::equals);
        return Optional.of(new PublicFaqQuery(text, exactKeyword ? topic : null, topic, true));
    }

    static PreviousTurn modelHistory(PreviousTurn previous, PublicHelp help) {
        if (previous == null) return null;
        var query = parse(previous.question(), help).orElse(null);
        if (query == null) return previous;
        if (!query.searchable()) return null;
        // 이전 버전 기록에도 원문이 남을 수 있어 공개 문서로 확인된 문답만 다시 구성해요.
        return help.articles().stream()
                .filter(article -> query.topic() == null || article.equals(query.topic()))
                .filter(article -> previous.answer().equals(article.a()) || previous.answer().equals(article.a() + "\n" + article.q()))
                .map(article -> new PreviousTurn(article.q(), article.a()))
                .findFirst().orElse(null);
    }

    boolean covers(PublicHelp.Article article) {
        return coversDetails(PublicHelp.normalize(text), article);
    }

    static String registrationTerms(String query, String previous) {
        if (!FEE.matcher(query).find() && !DURATION.matcher(query).find()) return "";
        String subject = DETAIL_FOLLOWUP.matcher(query).matches() ? previous + query : query;
        return refersToRegistration(subject) ? subject : "";
    }

    static boolean refersToRegistration(String normalized) { return REGISTRATION.matcher(normalized).find(); }

    static boolean onlyRegistrationDetail(String query) {
        var subject = REGISTRATION.matcher(query);
        if (!subject.lookingAt()) return DETAIL_FOLLOWUP.matcher(query).matches();
        String detail = query.substring(subject.end());
        if (detail.startsWith("비") || detail.startsWith("료")) detail = "등록" + detail;
        return DETAIL_FOLLOWUP.matcher(detail).matches();
    }

    static boolean coversDetails(String normalized, PublicHelp.Article article) {
        String source = PublicHelp.normalize(article.q() + " " + article.a());
        // 등록·입점 조건을 묻는 일부 문장이 다른 주제의 답변에 묻히지 않게 한다.
        if (refersToRegistration(normalized) && !article.registrationTopic()) return false;
        if (!registrationTerms(normalized, "").isEmpty()) {
            if (!article.id().equals("store-registration")) return false;
            if (FEE.matcher(normalized).find() && !FEE.matcher(source).find()) return false;
            if (DURATION.matcher(normalized).find() && !DURATION.matcher(source).find()) return false;
        }
        boolean merchantReview = (normalized.contains("사업자") || normalized.contains("점주") || normalized.contains("입점"))
                && (normalized.contains("심사") || normalized.contains("승인"));
        if (merchantReview && (!article.id().equals("store-registration")
                || normalized.matches(".*(?:기한|기간|시간|며칠|당일|주말|언제|걸리|걸려|이내|안에).*"))) return false;
        // 액수·발급·수정 등 세부 조건은 해당 원문에서도 확인할 수 있어야 한다.
        return SPECIFIC_TERMS.matcher(normalized).results().allMatch(match -> source.contains(match.group()));
    }
}
