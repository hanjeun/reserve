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
            "(?:대화|채팅|메시지|메세지|쪽지)(?:방|내용|내역|기록|원문|미리보기)|(?:받은|보낸|나눈)(?:대화|채팅|메시지|메세지|쪽지)"
            + "|(?:내|제|저의|나의|우리|저희)가?(?:찜|즐겨찾기|알림|계정|주문|예약(?:번호|기록|내역|목록|일정|상태))"
            + "|(?:찜|저장)(?:한|해둔|해놓은)(?:가게|곳|매장|업체)|(?:쓴|작성한|남긴|올린)(?:후기|리뷰|댓글|게시글)"
            + "|(?:주문|결제|거래)(?:번호|내역|목록|상태)|(?:계정|회원|고객|개인)정보|고객명단");
    private static final Pattern RECORD_SUBJECT = Pattern.compile(
            "(?:내|제|저희|우리|운영하는|운영중인)(?:가게|매장|사업장|업체|점포|지점|사업자)"
            + "|(?:사업자|점주|사장님)(?:인증|심사|등록)|입점신청|(?:예약금|보증금)(?:을)?(?:받|낸|입금)|예약(?:건|자명단)");
    private static final Pattern RECORD_REQUEST = Pattern.compile(
            "어디까지|어디쯤|진행(?:중|됐|되었|상황)|심사중|반려|보류|상태|현황|결과|승인여부"
            + "|조회|열람|보여|불러|명단|목록|내역|건수|매출|정산");
    private static final Pattern MULTIPLE = Pattern.compile("둘\\s*다|각각|[?？]\\s*\\S");
    private static final Pattern CONJUNCTION = Pattern.compile("(?:와|과|하고)\\s+?.");
    private static final Pattern PROCEDURE = Pattern.compile(
            "어디|어딜|어느|언제|어떻|어떡|어떤|무슨|무엇|뭘|뭐부터|메뉴|방법|절차|기준|가능여부|먼저|얼마나|왜그래|"
            + "가게마다|매장마다|달라|똑같|해야|돼야|하나요|되나요|인가요|할수있|쓸수있|적을수있|될수있|거죠|통로가있|"
            + "(?:써|남겨|적어)도(?:돼|되)|(?:가게|마이페이지)(?:로|에)(?:바로)?가(?:나요|면)|누구(?:의)?승인");
    private static final Pattern CHECK_STEP = Pattern.compile("(뭘|무엇을)\\s*확인해요[?？]?$");
    private static final Pattern INPUT_ALTERNATIVE = Pattern.compile(
            "(?:시간|시각)(?:을|를)?(?:직접)?(?:쓰|입력하|적)는대신");
    private static final Pattern PERSONAL_ACTION = Pattern.compile(
            "[0-9]|(?:내|제|저의|나의)예약|(?:오늘|내일|모레|어제)(?:내|제|예약)|대신|지금바로|"
            + "(?:예약|신청|취소|결제|승인|확정|조회|검색|등록|접수)해(?:줘|줄|주)|작성해(?:줘|줄|주)|초안|써줘");
    private static final Pattern REGISTRATION = Pattern.compile(
            "입점(?!한|된|해있)|(?:사업자|점주|사장)(?:님)?(?:인증|등록|심사)|(?:가게|매장|업체)(?:를|을)?등록");
    private static final Pattern WANTED_STORE = Pattern.compile(
            "예약\\s*(?:을\\s*)?받았으면\\s*(?:하는|좋을)\\s*(?=가게|매장|업체)");
    private static final Pattern NOT_A_SUGGESTION = Pattern.compile(
            "^(?:(?:손님|고객)(?:으로|입장에서))?(?:가게|매장)?입점(?:제안|요청)(?:하는거|이|은)?(?:말고|아니라)요?");
    private static final Pattern OWNER_PROCEDURE = Pattern.compile(
            "(?:제가|저희가|내가)(?:직접)?(?:운영하는|운영중인|차린)(?:가게|매장|업체)"
            + "(?:은|는|을|를|도|(?:의|에서)?예약(?:을)?받으려면)?"
            + "(?:(?:reserve|리저브|서비스|앱)에(?:서|도)?)?"
            + "(?:어떻게(?:등록|입점)해요|(?:등록|입점)(?:하는)?(?:방법|절차)"
            + "|(?:뭐부터|무엇부터|무엇을먼저)(?:준비)?해야(?:해요|돼요|하나요|되나요)"
            + "|(?:어떻게|어디서|어디에)?(?:(?:등록|입점)(?:하나요|하죠|하려면요?)|(?:등록할|입점할|올릴)수있(?:나요|어요|을까요)))");
    private static final String SCREEN = "(?:어디(?:에서|서|에)?|(?:어느|어떤)(?:메뉴|화면)(?:에서|에|으로)?)";
    private static final Pattern APPROVED_OWNER_SCREEN = Pattern.compile(
            "(?:이미)?사업자인증(?:은|을|이)?(?:이미)?(?:받았|끝났|마쳤|완료했|완료됐)(?:고요?|는데요?|어요|습니다)"
            + "(?:(?:제가|저희가|내가)(?:직접)?운영(?:할|하는|중인)|제|내|우리|저희|새)?(?:가게|매장|업체|지점)(?:은|는|을|를)?"
            + "(?:이제)?" + SCREEN + "(?:올려요|올리나요|올리죠|(?:등록|추가)(?:하나요|해요|하죠|하면되나요))");
    private static final Pattern OWNER_APPROVAL = Pattern.compile(
            "(?:누구(?:의)?승인|누가(?:사업자인증을?)?승인|관리자(?:가|의)?승인)");
    private static final Pattern AUTO_APPROVAL = Pattern.compile(
            "예약(?:은|을)?(?:신청을?|접수를?|요청을?)?(?:한번)?(?:넣으면|하면|할때|하고나면)(?:바로)?"
            + "자동(?:으로)?(?:승인|확정)(?:이에요|인가요|돼요|되나요|되는건가요)"
            + "(?:(?:아니면)?(?:가게|매장|업체)(?:마다|별로)(?:달라요|다른가요|달라지나요|다른건가요))?");
    private static final Pattern CONFIRMATION_MENU = Pattern.compile(
            "예약(?:을)?(?:신청|접수)(?:만)?(?:된|한)건지(?:승인|확정)(?:까지)?(?:난|된)건지"
            + "(?:확인|구분)(?:하는|할수있는)(?:메뉴|화면)(?:가|이)?(?:있나요|있어요|어디예요)");
    private static final Pattern CONFIRMATION_SCREEN = Pattern.compile(
            "예약(?:을)?(?:신청을?|접수를?|요청을?)(?:넣고|하고|넣은|한)(?:나서|후에?|뒤에?|다음에?)?"
            + "(?:진짜|실제로|정말)?(?:확정|승인)(?:인건|인지|됐는지|된건지|여부[는를]?|상태[는를]?)"
            + SCREEN + "(?:들어가서?)?(?:보면알아요|보면되나요|봐요|보나요|확인하나요|확인해요|(?:볼|확인할)수있나요)");
    private static final Pattern FEE = Pattern.compile("(?:가입|등록|입점)(?:비(?!교)|료)|연회비|비용|수수료|무료|유료|얼마(?:예요|에요|인가요|죠)");
    private static final Pattern DURATION = Pattern.compile("며칠|당일|소요|기한|기간|얼마나걸|언제승인|걸려|걸리|이내");
    // 겹치는 어미는 기본 단위로 읽고 이미 읽은 구간을 다시 검사하지 않는다.
    private static final Pattern DETAIL_FOLLOWUP = Pattern.compile(
            "^(?:그럼|그러면|혹시)?(?:등록비|입점비|비용|수수료|무료|유료|심사|승인|기간|며칠|얼마)"
            + "(?:까지|기간|며칠|얼마|걸[려리]|인가요|예요|에요|[이가은는나요죠])*+$");
    private static final Pattern SPECIFIC_TERMS = Pattern.compile(
            "대기신청|대기순|대기번호|대기열|순번|앞당|유료|웨이팅|예매|입장권|티켓|벌점|위약금|수수료|전액|입금일|영수증|삭제|수정|편집|지우|지워|고치|기프트카드|상품권|현금|할부|무이자|계좌이체|"
            + "분할|분납|분담|나눠|나누|나눌|쪼개|각자|따로|반반|더치페이|개별결제|복합결제|답글|댓글|알림|푸시|통지|"
            + "동영상|사진|첨부|익명|비공개|숨기|닉네임|사업자등록|서류|비밀번호|홈페이지|식사시간|대기명단|당일승인|변경|바꾸|옮기|"
            + "적립|쿠폰|포인트|보상|할인|환불기간|환불일|몇명까지|최대인원|"
            + "심사기간|승인기간|처리기한|입점비|가입비|등록비|연회비|보장|자동환불|몇(?:퍼센트|프로)|(?<![0-9])[0-9]++(?:만원|원|퍼센트|시간|일이내)");
    private static final Pattern REFUND_TIME = Pattern.compile("언제|며칠|얼마나걸|걸려|걸리|이내|들어오|들어와|입금");

    private static boolean multipleRequests(String text) {
        if (MULTIPLE.matcher(text).find()) return true;
        int both = text.lastIndexOf("모두");
        if (both < 0) return false;
        var conjunction = CONJUNCTION.matcher(text);
        return conjunction.find() && conjunction.end() <= both;
    }

    static boolean guideQuestion(String question) {
        if (question.isBlank() || question.length() > 160 || PRIVATE_INPUT.matcher(question).find()
                || multipleRequests(question)) return false;
        // 보관 여부를 묻는 가게 등록 초안만 글쓰기 요청과 구분해요.
        String text = PublicHelp.normalize(question)
                .replaceAll("(?:등록|수정|저장한)초안(?=(?:은|이)?(?:남아|유지|다시열))", "임시저장");
        return !PERSONAL_ACTION.matcher(text).find();
    }

    static Optional<PublicFaqQuery> parse(String input, PublicHelp help) {
        var match = PREFIX.matcher(Normalizer.normalize(input, Normalizer.Form.NFKC).strip());
        if (!match.matches()) return Optional.empty();
        return Optional.of(published(match.group(1).strip(), help));
    }

    // 일반 문장도 명시한 FAQ와 같은 원문 검사를 통과해야 해요. 개인 실행 요청을 안내로 바꾸지 않아요.
    static Optional<PublicFaqQuery> procedure(String question, PublicHelp help) {
        if (question.length() > 160) return Optional.empty();
        String text = Normalizer.normalize(question, Normalizer.Form.NFKC).strip();
        String normalized = PublicHelp.normalize(text);
        if (!PROCEDURE.matcher(normalized).find() || PERSONAL_ACTION.matcher(INPUT_ALTERNATIVE.matcher(normalized).replaceFirst("")).find()) return Optional.empty();
        // ‘뭘 확인해요?’와 ‘확인해 줘’를 구분하고 나머지 문장에는 같은 개인 조회 검사를 적용해요.
        var query = published(CHECK_STEP.matcher(text).replaceFirst("$1 확인하나요?"), help);
        return query.expected(help).isPresent() ? Optional.of(query) : Optional.empty();
    }

    private static PublicFaqQuery published(String text, PublicHelp help) {
        if (text.isEmpty() || text.length() > 160 || PRIVATE_INPUT.matcher(text).find()) {
            return DECLINED;
        }
        String normalized = PublicHelp.normalize(text);
        // 자동 승인과 가게별 차이는 같은 정책이에요. 정해진 절차 질문 전체가 맞을 때만 공개 제목을 써요.
        boolean automatic = AUTO_APPROVAL.matcher(normalized).matches();
        if (!automatic && multipleRequests(text)) return DECLINED;
        if (automatic || CONFIRMATION_SCREEN.matcher(normalized).matches() || CONFIRMATION_MENU.matcher(normalized).matches()) {
            return help.articles().stream()
                    .filter(item -> "confirmation".equals(item.id()) && item.describesIntent(normalized))
                    .filter(item -> automatic ? item.a().contains("자동 승인") && item.a().contains("달라")
                            : item.a().contains("내 예약") && item.a().contains("확정"))
                    .findFirst().map(PublicFaqQuery::titleOnly).orElse(DECLINED);
        }
        var exact = help.exactArticle(text);
        // 운영자가 일반 등록 절차만 물으면 공개 제목으로 치환해요. 원문은 벡터나 모델에 넘기지 않아요.
        String owner = NOT_A_SUGGESTION.matcher(normalized).replaceFirst("");
        if (exact.isEmpty() && (OWNER_PROCEDURE.matcher(owner).matches()
                || APPROVED_OWNER_SCREEN.matcher(owner).matches())) {
            return help.uniqueArticle(owner)
                    .filter(item -> "store-registration".equals(item.id()) && item.describesIntent(owner))
                    .map(PublicFaqQuery::titleOnly).orElse(DECLINED);
        }
        // ‘예약받았으면 하는 가게’는 과거 접수 기록이 아니에요. 나머지 문장은 같은 개인정보 검사를 거쳐요.
        String reviewText = WANTED_STORE.matcher(text).replaceFirst("찾는 ");
        boolean wish = !reviewText.equals(text);
        // 이외의 '제가', '언제 예약' 등은 공개 제목·예문 전체와 일치하는 경우만 허용해요.
        if ((exact.isEmpty() || !help.isPublishedQuestion(normalized))
                && (PRIVATE_CONVERSATION.matcher(normalized).find() || AssistantGuidance.declinesLookup(normalized)
                || (RECORD_SUBJECT.matcher(normalized).find() && RECORD_REQUEST.matcher(normalized).find())
                || ReplyDraftPolicy.needsManualReview(reviewText)
                || LocalAiMemberTools.parse(text) != null
                || SupportTriage.requestsStaff(text) || SupportTriage.forLiveChat(text) != null)) {
            return DECLINED;
        }
        if (exact.isPresent()) return coversDetails(normalized, exact.get())
                ? new PublicFaqQuery(text, exact.get(), exact.get(), true) : DECLINED;

        // 점주 인증과 예약 확정에 모두 쓰이는 ‘승인’의 대상을 구분해요.
        if (refersToRegistration(normalized) && OWNER_APPROVAL.matcher(normalized).find()) {
            if (normalized.contains("예약") || RECORD_REQUEST.matcher(normalized).find() || help.unrelatedSubject(text)
                    || help.articles().stream().anyMatch(item -> !"store-registration".equals(item.id())
                    && !"confirmation".equals(item.id()) && (item.score(normalized) > 0 || item.describesIntent(normalized)))) {
                return DECLINED;
            }
            return help.articles().stream().filter(item -> "store-registration".equals(item.id()))
                    .filter(item -> item.describesIntent(normalized) && item.a().contains("관리자 승인")
                            && coversDetails(normalized, item))
                    .findFirst().map(PublicFaqQuery::titleOnly).orElse(DECLINED);
        }
        var topics = help.matchingTopics(normalized);
        if (normalized.isEmpty() || topics.size() > 1 || help.unrelatedSubject(text)) return DECLINED;
        var topic = topics.isEmpty() ? null : topics.getFirst();
        if (wish) {
            return topic != null && "missing-store".equals(topic.id()) && topic.describesIntent(normalized)
                    && !RECORD_REQUEST.matcher(normalized).find() && coversDetails(normalized, topic)
                    ? titleOnly(topic) : DECLINED;
        }
        var candidates = topic == null ? help.articles() : topics;
        if (candidates.stream().noneMatch(article -> coversDetails(normalized, article))) return DECLINED;
        boolean exactKeyword = topic != null && topic.keywords().stream().map(PublicHelp::normalize).anyMatch(normalized::equals);
        return new PublicFaqQuery(text, exactKeyword ? topic : null, topic, true);
    }

    private static PublicFaqQuery titleOnly(PublicHelp.Article article) {
        return new PublicFaqQuery(article.q(), article, article, true);
    }

    static PreviousTurn modelHistory(PreviousTurn previous, PublicHelp help) {
        if (previous == null) return null;
        var query = parse(AssistantGuidance.withoutAddress(previous.question()), help).orElse(null);
        if (query == null) return previous;
        // 이전 버전 기록에도 원문이 남을 수 있어 공개 문서로 확인된 문답만 다시 구성해요.
        return query.expected(help).filter(article -> article.matchesAnswer(previous.answer()))
                .map(article -> new PreviousTurn(article.q(), article.a())).orElse(null);
    }

    // 검색 도구의 결과와 후속 문답에서 주제와 의도가 같은지 동일하게 검사해요.
    Optional<PublicHelp.Article> expected(PublicHelp help) {
        if (!searchable) return Optional.empty();
        var target = direct;
        if (target == null) {
            String normalized = PublicHelp.normalize(text);
            var intents = help.articles().stream().filter(item -> item.describesIntent(normalized)).limit(2).toList();
            if (intents.size() > 1) return Optional.empty();
            target = intents.isEmpty() ? topic : intents.getFirst();
        }
        return Optional.ofNullable(target).filter(help.articles()::contains).filter(this::covers)
                .filter(article -> topic == null || article.equals(topic));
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
        if (normalized.contains("환불") && REFUND_TIME.matcher(normalized).find() && !REFUND_TIME.matcher(source).find()) return false;
        boolean merchantReview = (normalized.contains("사업자") || normalized.contains("점주") || normalized.contains("입점") || normalized.contains("사장"))
                && (normalized.contains("심사") || normalized.contains("승인"));
        if (merchantReview && (!article.id().equals("store-registration")
                || QuestionText.containsAny(normalized, "기한", "기간", "시간", "며칠", "당일", "주말", "언제", "걸리", "걸려", "이내", "안에"))) return false;
        // 액수·발급·수정 등 세부 조건은 해당 원문에서도 확인할 수 있어야 한다.
        return SPECIFIC_TERMS.matcher(normalized).results().allMatch(match -> source.contains(match.group()));
    }
}
