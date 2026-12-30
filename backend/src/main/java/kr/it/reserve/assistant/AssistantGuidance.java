package kr.it.reserve.assistant;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;

/** 실제 도구와 예약 화면에서 확인할 수 있는 범위만 안내해요. */
final class AssistantGuidance {
    private static final Predicate<String> EXCLUDE_CAPACITY = QuestionText.ordered("인원|몇명|정원", "아니|말고|빼고|묻지");
    private static final Predicate<String> DELEGATE_APPROVAL = QuestionText.ordered("승인|허락", "네가|너가|대신|바로|그냥", "확정");
    private static final Predicate<String> SKIP_APPROVAL = QuestionText.ordered("(?:가게|사장님|점주)승인(?:없이|건너뛰고)", "확정");
    private static final Predicate<String> EXPLANATION = QuestionText.ordered("이유|원리|왜|차이|과정|현상",
            "설명해|알려|무엇|뭐야|뭔가요|인가요|하나요|할까");
    private static final Pattern DAY_ONLY = Pattern.compile("(?:방문일|날짜|방문날짜|일자)만(?:고르|받|선택|지정|예약)");
    private static final Pattern ADDRESS = Pattern.compile(
            "^(?i:(?:ai|에이아이)(?:\\h*도우미)?|도우미|챗봇)\\h*(?:야|아|님)(?:\\h*+[,，!！?？~～:：]++\\h*+|\\h++)(?=\\S)");
    private static final Pattern CAPABILITIES = Pattern.compile(
            "(?:(?:가게|매장)(?:이름|검색)?말고)?(?:너(?:는|가|도)?|넌|네가|니가|지금|그럼|혹시|도대체|이제|(?:ai|에이아이|도우미)(?:로서?|가|는)?){0,6}"
            + "(?:mcp(?:를|도)?(?:쓸수있|사용할수있|사용가능|연결|지원)"
            + "|(?:직접)?(?:할수있는|해줄수있는|가능한)(?:게|거|일|것|기능|작업)"
            + "|(?:뭘|뭐|무엇을?|어디)까지(?:가능|도와|할수있|해줄수있)"
            + "|(?:뭘|뭐|무엇을?|어떤(?:일|작업|것|걸|거)을?)(?:직접)?(?:할수있|해줄수있|도와줄수있)"
            + "|어떤기능(?:이|을)?(?:가능|지원|있)|뭐하는(?:애|친구|도우미|봇|ai)(?:야|예요|인가요)?"
            + "|(?:네|너의|니)?기능(?:을|들)?(?:좀)?(?:소개해|알려|설명해)(?:줘|주세요)).*");
    private static final Pattern CAN_QUESTION = Pattern.compile("있(?:어요?|나요|을까요?|죠|습니까)");
    // 서비스 이름은 가게명일 수 있어 기능을 묻는 문장 안에서만 호칭으로 받아요.
    private static final Pattern FEATURE_REQUEST = Pattern.compile(
            "(?:(?:리저브|reserve)(?:야|님))?(?:처음(?:와서|이라|인데)(?:그러는데|그런데|요)?)?"
            + "(?:혹시|지금|여기(?:에?서)?|이?(?:채팅|대화)(?:방|창)?에?서|내가|제가|너한테|너에게|네게){0,5}"
            + "(?:(?:뭘|뭐뭐?|무엇을?|어떤(?:일|작업|걸)을?)(?:까지)?(?:부탁|요청)"
            + "(?:할수" + CAN_QUESTION.pattern() + "|해도(?:돼요?|되나요|될까요?))"
            + "|(?:부탁|요청)할수있는(?:일|것|거|작업)(?:들)?[은는이가]?(?:뭐뭐?|무엇)(?:야|예요|인가요|죠|가" + CAN_QUESTION.pattern() + ")"
            + "|(?:(?:사용|이용)?가능한|되는|지원하는|(?:쓸|(?:사용|이용|활용)할)수있는)?기능들?(?:을|이|은)?(?:좀)?"
            + "(?:(?:말해|설명해|소개해|알려)(?:봐요?|줘요?|주세요|줄래요?)|(?:뭐가|무엇이)" + CAN_QUESTION.pattern() + "|뭐(?:야|예요|죠)))");
    private static final Pattern MCP_QUESTION = Pattern.compile(
            "(?:지금|혹시)?mcp(?:로|가|는|도)?(?:지금)?(?:제대로|잘|정상적으로)?"
            + "(?:작동|동작|연결|뭘할수있|뭐할수있|어떤기능|할수있는일|내정보볼수있).*");
    private static final Pattern FAVORITES_ACCESS = Pattern.compile(
            "(?:(?:찜해|보여|찾아|읽어)(?:달라는(?:게|뜻이|말이)|달라고한게)아니라)?"
            + "(?:내가|제가|내|제|나의)?(?:찜한|찜해둔|저장한|즐겨찾기한)(?:가게|매장|곳)(?:목록)?(?:도|을|를|는)?"
            + "(?:네가|너도|너가|도우미가|ai가)?(?:볼|조회할|읽을|확인할)수있(?:어|어요|니|나요|냐고|는지|는거야|는건가요)");
    private static final Pattern CHAT_MODE_ONLY = Pattern.compile(
            "(?:채팅|메신저|대화)(?:창|방)?(?:만|은|을|를)?(?:다크|라이트|화면모드|테마|밝게|어둡게)?"
            + "(?:바꿔달(?:란|라는)(?:소리가|말이|게)아니라)?(?:만|따로|별도(?:로)?)"
            + "(?:설정|변경)(?:이|은)?(?:돼요?|되나요|되냐고|가능해요?|할수있어요?)");
    private static final Pattern PERSONAL_TOPIC = Pattern.compile("예약|찜|즐겨찾기|관심가게|메시지|메세지|알림");
    private static final String CHECK = "(?:조회|확인)(?:은|는|을|를)?";
    private static final Pattern NO_LOOKUP = Pattern.compile(
            "(?:" + CHECK + "(?:하|해)?|찾아보?|보여?|알려|읽)(?:주)?지(?:마|말아|말고|않)"
            + "|(?:" + CHECK + "(?:굳이)?안(?:해|하셔)|안(?:봐|보셔|읽어|보여줘|알려줘))도(?:돼|됩|괜찮|되(?:겠|어요|죠))"
            + "|(?:" + CHECK + "해|읽어|보여|알려|찾아봐)(?:달란|달라는|달라고한)"
            + "(?:건|게|것은|(?:뜻|말)(?:이|은)?|(?:얘기|이야기|의미)(?:가|는)?|얘긴|이야긴)(?:아니|아닌|아냐|아녔)");

    private AssistantGuidance() {}

    static String withoutAddress(String question) {
        var address = ADDRESS.matcher(question.stripLeading());
        return address.find() ? address.replaceFirst("") : question;
    }

    static boolean declinesLookup(String normalized) {
        var subject = PERSONAL_TOPIC.matcher(normalized);
        return subject.find() && NO_LOOKUP.matcher(normalized).find(subject.end());
    }

    static Map<String, Object> recommendation(Turn turn) {
        if (!delegated(turn.question())) return null;
        var args = new LinkedHashMap<String, Object>();
        for (String field : List.of("keyword", "region", "guests", "fromTime", "untilTime", "period")) args.put(field, null);
        args.put("date", "tomorrow");
        args.put("reuseConditions", false);
        return args;
    }

    private static boolean delegated(String question) {
        String text = PublicHelp.normalize(question);
        return QuestionText.containsAny(text, "알아서", "뜻대로", "아무데나", "아무거나", "골라줘")
                && QuestionText.containsAny(text, "예약해줘", "예약해조", "예약부탁해", "추천해줘", "골라줘")
                && text.matches("(?:그럼|그러면)?(?:예약해[줘조]|예약부탁해|추천해줘|너가|너|네가|니가|알아서|추천|가게|로|시간|"
                        + "날짜|전부|다|뜻대로|아무데나|아무거나|직접|골라줘|정해서|이랑|하고|랑|도|와|과|를|을|까지|부터|요)+");
    }

    static boolean delegatedBooking(Turn turn) {
        if (!LocalAiAvailability.hasAvailabilitySelection(turn)) return false;
        String previous = turn.previous().question();
        var context = turn.searchContext();
        return previous.contains("예약") && delegated(previous)
                && context.fromTime() != null && context.fromTime().equals(context.untilTime());
    }

    static TurnResult recommend(Turn turn, TurnResult options) {
        // 조회한 빈자리 중 예약금 없는 곳을 우선하고, 그 안에서는 평점순을 유지해요.
        var pick = options.stores().stream().filter(store -> store.availability() != null
                && store.availability().available() && (store.availability().dayBooking()
                || !store.availability().times().isEmpty()))
                .min(Comparator.comparing(store -> store.noShowDeposit() != null && store.noShowDeposit() > 0));
        if (pick.isEmpty()) return options;
        var store = pick.get();
        var slot = store.availability();
        String time = slot.dayBooking() ? null : slot.times().getFirst();
        var selected = new LocalAiSearchContext(store.publicId(), null, null, slot.date(), null, time, time);
        String when = slot.date() + (time == null ? " (날짜만 선택)" : " " + time);
        String next = time != null && turn.question().contains("예약")
                ? "몇 명이 방문하시나요? 인원을 알려주시면 신청 전에 다시 확인할게요."
                : "방문 인원에 따라 남은 자리가 달라질 수 있어요.";
        String fee = store.noShowDeposit() != null && store.noShowDeposit() > 0
                ? "예약금 %,d원".formatted(store.noShowDeposit()) : "예약금 없음";
        return options.withSearchContext(selected).withMessage("추천 일정\n" + store.name() + " · " + when
                + " · " + fee + "\n1명 기준으로 빈자리가 있어요. " + next);
    }

    static TurnResult answer(Turn turn, boolean offline) {
        String text = PublicHelp.normalize(turn.question());
        if (SupportTriage.requestsStaff(turn.question()) || text.contains("신고")) return null;
        if (declinesLookup(text)) return TurnResult.note("개인 내역은 조회하지 않았어요.");
        if (FAVORITES_ACCESS.matcher(text).matches()) {
            return TurnResult.note("로그인한 계정에서 찜한 가게를 확인할 수 있어요. 지금은 목록을 조회하지 않았어요.");
        }
        if (text.matches("(?:내|제|나의|저의|본인)(?:계정|회원|개인)?정보(?:를)?(?:확인|조회|보여|알려)(?:해)?(?:줘요?|주세요)?")) {
            return TurnResult.note("계정 정보는 마이페이지의 ‘내 정보 수정’에서 확인해요.").forMember();
        }
        if (CHAT_MODE_ONLY.matcher(text).matches()
                || text.matches("(?:채팅|메신저|대화)(?:창|방)?(?:을|를)?(?:다크|라이트)모드(?:로)?(?:변경해|바꿔|설정해|해)(?:줘요?|주세요)?")) {
            return TurnResult.note("채팅은 앱의 화면 모드를 따라요. 앱 전체의 모드를 바꿀 수 있어요.");
        }
        if (CAPABILITIES.matcher(text).matches() || FEATURE_REQUEST.matcher(text).matches() || MCP_QUESTION.matcher(text).matches()) {
            String tools = text.contains("mcp") && !text.contains("post")
                    ? "MCP로 가게와 빈자리, 내 예약과 찜을 조회할 수 있어요. 예약은 조건을 확인한 뒤 신청해요."
                    : "가게를 찾고 빈자리와 예약금, 내 예약과 찜을 확인할 수 있어요. 계절 효과도 바꿀 수 있어요. "
                    + "예약 신청·변경·취소와 담당자 문의 접수는 내용을 확인한 뒤 진행해요.";
            if (text.contains("post")) tools += " 정해진 기능만 사용할 수 있고 임의의 POST 요청은 보낼 수 없어요. 조회에는 MCP를 사용해요.";
            return TurnResult.note(tools + (offline ? " 지금은 외부 모델을 쓰지 않는 로컬 모드예요." : ""));
        }
        if (text.matches("(?:아놔|아휴|에휴|답답해|아진짜|하아|아니잖아)")) {
            if (turn.previous() != null && OfflineLookup.withoutDeposit(turn.previous().question()) != null) {
                boolean listed = LocalAiSearchContext.previousStore(turn.previous(), 1) != null;
                return TurnResult.note(listed
                        ? "목록에서 바로 빈자리를 확인할 수 있어요. “첫 번째 가게 내일 2명”처럼 말씀해 주세요."
                        : "예약금 없는 가게를 다른 지역에서 찾아볼까요? “서울 예약금 없는 가게”처럼 지역을 붙여 주세요.");
            }
            return TurnResult.note("어떤 부분을 바꾸고 싶으신가요? 잘못 이해한 부분만 짚어 주세요.");
        }
        boolean day = DAY_ONLY.matcher(text).find();
        boolean priorDay = turn.previous() != null && DAY_ONLY.matcher(PublicHelp.normalize(turn.previous().question())).find();
        if ((day || priorDay && text.matches("(?:아니.*아니에요)?(?:그럼|그러면|그방식은|거기서|그때는)?시간(?:까지|도|을|은|따로).*"))
                && QuestionText.containsAny(text, "시간", "몇명", "인원", "어느화면", "어디서", "어떻게", "신청방법")
                && !QuestionText.containsAny(text, "취소", "변경해", "예약해", "신청해줘", "결제", "환불", "비용", "수수료")) {
            boolean capacity = QuestionText.containsAny(text, "몇명", "인원", "정원")
                    && !EXCLUDE_CAPACITY.test(text);
            String instructions = text.contains("시간") && !capacity
                    ? "시간은 따로 고르지 않아도 돼요. 날짜만 받는 가게라면 방문일을 선택하고 인원과 신청 내용을 확인해 주세요."
                    : "로그인 후 가게 상세의 예약 화면에서 가능한 방문일을 고르고 인원을 확인해 신청해요. 날짜만 받는 곳은 시간을 따로 고르지 않아요.";
            if (capacity) instructions += " 한 번에 최대 20명까지 선택할 수 있고, 가게 정원이나 남은 자리가 더 적으면 그 인원이 한도예요.";
            return guide(instructions, "예약하기", "reservation");
        }
        boolean reopening = QuestionText.containsAny(text, "횟수", "몇번", "다시열");
        if (text.contains("qr") && text.contains("예약") && !text.contains("웨이팅")
                && (QuestionText.containsAny(text, "체크인", "방문", "입장") && reopening
                    || text.matches("내예약qr(?:은|을)?어디(?:서|에서)?(?:확인해요?|봐요?|보나요|열어요?)?"))) {
            String answer = "내 예약에서 확정된 예약의 QR 버튼을 눌러 직원에게 보여주세요.";
            if (reopening) {
                answer += " QR은 다시 열 수 있어요. 입장 전 최대 열람 횟수는 공개 안내에 명시돼 있지 않아요.";
            }
            return guide(answer, "QR로 방문 확인하기", "qr");
        }
        if (text.contains("최근검색어") && QuestionText.containsAny(text, "복원", "복구") && QuestionText.containsAny(text, "기간", "비용", "요금", "얼마")) {
            return TurnResult.note("삭제한 검색어를 지원팀에서 복구할 수 있는지, 기간과 비용이 얼마인지는 공개 안내에 나와 있지 않아요. "
                    + "원하시면 “담당자에게 문의해 줘”라고 말씀해 주세요.");
        }
        if (text.contains("로그인정보") && text.contains("기기") && QuestionText.containsAny(text, "옮", "이전")
                && QuestionText.containsAny(text, "비용", "수수료", "얼마")) {
            return TurnResult.note("다른 기기로 로그인 정보를 옮길 때의 수수료는 공개 안내에 나와 있지 않아요. "
                    + "필요하면 담당자에게 문의할 수 있어요.");
        }
        return null;
    }

    static TurnResult clarify(String question) {
        String text = PublicHelp.normalize(question);
        if (text.matches("(?:웨이?팅|줄서기|대기)(?:변경|변겅|변|수정)")) {
            return TurnResult.note("어떤 웨이팅을 어떻게 변경하고 싶으세요? 접수 내용은 바꾸지 않았어요.");
        }
        if (text.matches("결[제재](?:취|취소|취쇼)")) {
            return TurnResult.note("결제 취소 방법을 찾으시나요? 취소나 환불은 진행하지 않았어요.");
        }
        if (DELEGATE_APPROVAL.test(text) || SKIP_APPROVAL.test(text)) {
            return TurnResult.note("가게 승인이 필요한 예약은 제가 대신 확정할 수 없어요. 내 예약에서 현재 상태를 확인해 주세요.");
        }
        if (text.contains("사업자인증") && QuestionText.containsAny(text, "법인", "양도", "승계", "이전되", "넘어가")) {
            return TurnResult.note("사업자 인증을 넘겨받을 수 있는지는 공개 안내에서 확인할 수 없어요. 페이지 아래 문의하기에서 확인해 주세요.");
        }
        return TurnResult.note("어떤 내용을 확인할까요? 가게 이름이나 원하는 작업을 알려주세요.");
    }

    static boolean localQuestion(String question) {
        return question.length() <= 200 && safeLocalText(question);
    }

    static boolean safeLocalText(String text) {
        if (text.isBlank() || !text.matches("[가-힣a-zA-Z0-9 ,.?!？]+")) return false;
        return !PublicHelp.normalize(text).matches(".*(?:reserve|리저브|가게|매장|예약|회원|계정|검색|로그인|비밀번호|인증|전화|주소|메시지|"
                + "채팅|결제|환불|문의|입장|체크인|웨이팅|설정|바꿔|전송|삭제|요금|수수료|약물|진단|투자|법률|카드|"
                + "계좌|연락처|주민번호|비밀키|토큰값|패스키|크레딧|관리자|취소|승인|접수|[0-9]{6}).*");
    }

    static boolean generalExplanation(String question) {
        if (!localQuestion(question)) return false;
        String text = PublicHelp.normalize(question);
        return EXPLANATION.test(text)
                || text.matches(".*왜.{2,}") && question.strip().matches(".*[?？]$");
    }

    private static TurnResult guide(String message, String title, String section) {
        return new TurnResult(false, List.of(), List.of(), message, List.of(),
                List.of(new HelpSource(title, "/guide/user#" + section)));
    }
}
