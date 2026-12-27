package kr.it.reserve.assistant;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;

/** 실제 도구와 예약 화면에서 확인할 수 있는 범위만 안내해요. */
final class AssistantGuidance {
    private static final Pattern DAY_ONLY = Pattern.compile("(?:방문일|날짜|방문날짜|일자)만(?:고르|받|선택|지정|예약)");
    private static final Pattern ADDRESS = Pattern.compile(
            "^(?i:(?:ai|에이아이)(?:\\h*도우미)?|도우미)(?:야|아|님)(?:\\h+|[,，!！?？]+\\h*)(?=\\S)");
    private static final Pattern CAPABILITIES = Pattern.compile(
            "(?:(?:가게|매장)(?:이름|검색)?말고)?(?:너(?:는|가|도)?|네가|니가|지금|그럼|혹시|도대체|이제|(?:ai|에이아이|도우미)(?:로서?|가|는)?){0,6}"
            + "(?:mcp(?:를|도)?(?:쓸수있|사용할수있|사용가능|연결|지원)"
            + "|(?:직접)?(?:할수있는|해줄수있는|가능한)(?:게|거|일|것|기능|작업)"
            + "|(?:뭘|뭐|무엇을?|어디)까지(?:가능|도와|할수있|해줄수있)"
            + "|(?:뭘|뭐|무엇을?)(?:직접)?(?:할수있|해줄수있|도와줄수있)).*");
    private static final Pattern MCP_QUESTION = Pattern.compile(
            "(?:지금|혹시)?mcp(?:로|가|는|도)?(?:지금)?(?:제대로|잘|정상적으로)?"
            + "(?:작동|동작|연결|뭘할수있|뭐할수있|어떤기능|할수있는일|내정보볼수있).*");
    private static final Pattern NO_LOOKUP = Pattern.compile(
            ".*(?:예약|찜|즐겨찾기|관심가게|메시지|메세지|알림).*(?:조회|확인|보여|찾아|알려)(?:해|주)?(?:하지|지)(?:마|말아|말고|않).*");

    private AssistantGuidance() {}

    static String withoutAddress(String question) {
        var address = ADDRESS.matcher(question.stripLeading());
        return address.find() ? address.replaceFirst("") : question;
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
        return text.matches(".*(?:알아서|뜻대로|아무데나|아무거나|골라줘).*")
                && text.matches(".*(?:예약해[줘조]|예약부탁해|추천해줘|골라줘).*")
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
        if (NO_LOOKUP.matcher(text).matches()) return TurnResult.note("개인 내역은 조회하지 않았어요.");
        if (text.matches("(?:내|제|나의|저의|본인)(?:계정|회원|개인)?정보(?:를)?(?:확인|조회|보여|알려)(?:해)?(?:줘요?|주세요)?")) {
            return TurnResult.note("계정 정보는 마이페이지의 ‘내 정보 수정’에서 확인해요.").forMember();
        }
        if (text.matches("(?:채팅|메신저|대화)(?:창|방)?(?:을|를)?(?:다크|라이트)모드(?:로)?(?:변경해|바꿔|설정해|해)(?:줘요?|주세요)?")) {
            return TurnResult.note("채팅은 앱의 화면 모드를 따라요. 앱 전체의 모드를 바꿀 수 있어요.");
        }
        if (CAPABILITIES.matcher(text).matches() || MCP_QUESTION.matcher(text).matches()) {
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
                && text.matches(".*(?:시간|몇명|인원|어느화면|어디서|어떻게|신청방법).*")
                && !text.matches(".*(?:취소|변경해|예약해|신청해줘|결제|환불|비용|수수료).*")) {
            boolean capacity = text.matches(".*(?:몇명|인원|정원).*")
                    && !text.matches(".*(?:인원|몇명|정원).*(?:아니|말고|빼고|묻지).*");
            String instructions = text.contains("시간") && !capacity
                    ? "시간은 따로 고르지 않아도 돼요. 날짜만 받는 가게라면 방문일을 선택하고 인원과 신청 내용을 확인해 주세요."
                    : "로그인 후 가게 상세의 예약 화면에서 가능한 방문일을 고르고 인원을 확인해 신청해요. 날짜만 받는 곳은 시간을 따로 고르지 않아요.";
            if (capacity) instructions += " 한 번에 최대 20명까지 선택할 수 있고, 가게 정원이나 남은 자리가 더 적으면 그 인원이 한도예요.";
            return guide(instructions, "예약하기", "reservation");
        }
        if (text.contains("qr") && text.contains("예약") && !text.contains("웨이팅")
                && (text.matches(".*(?:체크인|방문|입장).*") || text.matches("(?:내)?예약qr(?:은|을)?어디(?:서|에서)?(?:확인해요?|봐요?|보나요|열어요?)?"))
                && text.matches(".*(?:어디|여는|열어야|횟수|몇번).*")) {
            String answer = "내 예약에서 확정된 예약의 QR 버튼을 눌러 직원에게 보여주세요.";
            if (text.matches(".*(?:횟수|몇번|다시열).*")) {
                answer += " QR은 다시 열 수 있어요. 입장 전 최대 열람 횟수는 공개 안내에 명시돼 있지 않아요.";
            }
            return guide(answer, "QR로 방문 확인하기", "qr");
        }
        if (text.contains("최근검색어") && text.matches(".*(?:복원|복구).*") && text.matches(".*(?:기간|비용|요금|얼마).*")) {
            return TurnResult.note("삭제한 검색어를 지원팀에서 복구할 수 있는지, 기간과 비용이 얼마인지는 공개 안내에 나와 있지 않아요. "
                    + "원하시면 “담당자에게 문의해 줘”라고 말씀해 주세요.");
        }
        if (text.contains("로그인정보") && text.contains("기기") && text.matches(".*(?:옮|이전).*")
                && text.matches(".*(?:비용|수수료|얼마).*")) {
            return TurnResult.note("다른 기기로 로그인 정보를 옮길 때의 수수료는 공개 안내에 나와 있지 않아요. "
                    + "필요하면 담당자에게 문의할 수 있어요.");
        }
        return null;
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
        return text.matches(".*(?:이유|원리|왜|차이|과정|현상).*(?:설명해|알려|무엇|뭐야|뭔가요|인가요|하나요|할까).*")
                || text.matches(".*왜.{2,}") && question.strip().matches(".*[?？]$");
    }

    private static TurnResult guide(String message, String title, String section) {
        return new TurnResult(false, List.of(), List.of(), message, List.of(),
                List.of(new HelpSource(title, "/guide/user#" + section)));
    }
}
