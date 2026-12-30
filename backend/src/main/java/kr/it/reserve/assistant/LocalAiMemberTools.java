package kr.it.reserve.assistant;

import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.notification.service.ReservationNotificationService;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;
import static kr.it.reserve.global.error.ChatException.aiUnavailable;

/** 현재 질문의 명시적인 요청만 처리해요. 브라우저 설정값과 대화 원문은 모델에 전달하지 않아요. */
final class LocalAiMemberTools {
    static final String READ = "read_device_settings";
    static final String CHANGE = "prepare_preference_change";
    static final String UNREAD = "get_my_unread";
    static final String REPLY = "choose_reply_conversation";
    static final List<String> SETTINGS = List.of("all", "chat", "theme", "surface", "season", "bubble",
            "background", "font", "preview");
    static final Map<String, List<String>> OPTIONS = Map.of(
            "theme", List.of("dark", "light", "system"),
            "surface", List.of("glass", "standard"),
            "season", List.of("on", "off"),
            "bubble", List.of("blue", "violet", "teal", "rose", "neutral"),
            "background", List.of("default", "sky", "mint", "lavender", "gray"),
            "font", List.of("default", "large", "largest"),
            "preview", List.of("on", "off"));
    private static final String SHOW = "(?:보여|확인해|열어|알려|조회해|읽어)(?:줘요?|주세요|줄래요?)?";
    private static final String SET = "(?:바꿔|변경해|설정해|해|적용해|맞춰)(?:줘요?|주세요|줄래요?)?";
    private static final Pattern INBOX = Pattern.compile(
            "(?:안읽은|읽지않은|미확인|새|미열람)(?:채팅|메시지|메세지|대화|쪽지)(?:함|방|목록|수|개수)?(?:이|가|을|를|는)?"
            + "(?:" + SHOW + "|(?:얼마나|뭐)?있(?:어|나요|니|어요)|몇(?:건|개)(?:이야|야|인가요|나?있(?:어|어요|나요)|예요)?)?");
    private static final String CHAT = "(?:채팅|메신저|대화)";
    private static final String BACKGROUND = CHAT + "(?:창|방)?배경(?:색상?|컬러)?";
    private static final String FONT = CHAT + "(?:창|방)?(?:글자|글씨|폰트)(?:크기|사이즈)?";
    private static final String PREVIEW = "(?:메시지|메세지|" + CHAT + "(?:목록)?(?:메시지|메세지)?)미리보기";
    private static final String QUERY = "(?:은|는|이|가|을|를)?(?:" + SHOW + "|뭐야|뭔가요|어때|어떻게되어있어|어떻게돼있어)";
    private static final Pattern READ_SETTING = Pattern.compile(
            "(?:이기기|화면|디자인|앱|브라우저)?(?:" + CHAT + "?(말풍선(?:색상?|컬러)?|모양|테마|화면모드|표면스타일|계절효과|눈효과)"
            + "(?:설정값?|상태)?|(" + CHAT + ")?설정값?)" + QUERY);
    private static final Map<String, Pattern> READ_CHAT = Map.of(
            "background", Pattern.compile(BACKGROUND + "(?:설정값?|상태)?" + QUERY),
            "font", Pattern.compile(FONT + "(?:설정값?|상태)?" + QUERY),
            "preview", Pattern.compile(PREVIEW + "(?:설정값?|상태)?" + QUERY));
    private static final Pattern SET_BACKGROUND = Pattern.compile(BACKGROUND + "(?:을|를)?"
            + "(기본|하늘색|민트색?|라벤더색?|회색|그레이)(?:으?로)?" + SET);
    private static final Pattern SET_FONT = Pattern.compile(FONT + "(?:을|를)?(기본|크게|아주크게)(?:으?로)?" + SET);
    private static final Pattern SET_PREVIEW = Pattern.compile(PREVIEW + "(?:을|를|좀)?(켜|꺼)(?:줘요?|주세요|줄래요?)?");
    private static final Pattern THEME = Pattern.compile("(?:화면|앱|테마|모양)?(?:을|를)?(다크|라이트|시스템)(?:모드|테마)?(?:으?로)?" + SET);
    private static final Pattern SURFACE = Pattern.compile("(?:표면스타일|표면|화면)?(?:을|를)?(리퀴드글래스|글래스|기본)(?:모드|스타일)?(?:으?로)?" + SET);
    private static final Pattern TOGGLE = Pattern.compile("(계절효과|눈효과|눈내리기|눈|리퀴드글래스|글래스|다크모드)(?:을|를)?(?:좀)?"
            + "(켜|꺼)(?:줘요?|주세요|줄래요?|줄수있(?:어|어요|나요|을까요))?");
    private static final Pattern STOP_SNOW = Pattern.compile(
            "(?:이?화면에|앱에서?)?(?:눈(?:이)?내리는(?:거|것|효과)|계절효과|눈효과)(?:가|를|는|좀)?(?:이제)?"
            + "(?:그만|안)(?:좀)?(?:보이게|나오게|내리게)(?:해(?:줘요?|주세요|줄래요?|줄수(?:있|없)(?:어|어요|나요|을까요?)))");
    private static final Pattern BUBBLE = Pattern.compile("(?:채팅|메신저|대화)?(?:내)?말풍선(?:색상?|컬러)?(?:을|를)?"
            + "(블루|파랑|파란색|바이올렛|보라색?|틸|청록색?|로즈|분홍색?|핑크|그레이|회색)(?:으?로)?" + SET);
    private static final Map<String, String> COLORS = Map.ofEntries(
            Map.entry("블루", "blue"), Map.entry("파랑", "blue"), Map.entry("파란색", "blue"),
            Map.entry("바이올렛", "violet"), Map.entry("보라", "violet"), Map.entry("보라색", "violet"),
            Map.entry("틸", "teal"), Map.entry("청록", "teal"), Map.entry("청록색", "teal"),
            Map.entry("로즈", "rose"), Map.entry("분홍", "rose"), Map.entry("분홍색", "rose"), Map.entry("핑크", "rose"),
            Map.entry("그레이", "neutral"), Map.entry("회색", "neutral"));

    private LocalAiMemberTools() {}

    record Intent(String tool, Map<String, Object> arguments) {}
    record Controls(String kind, String setting, String value, long expiresAt) {}

    static boolean internal(String name) {
        return READ.equals(name) || CHANGE.equals(name) || UNREAD.equals(name) || REPLY.equals(name);
    }

    private static final Pattern FIND_REPLY = Pattern.compile("답장(?:을|은|이)?(?:어디|보러|보는|확인하|찾으|읽으)");

    static Intent parse(String question) {
        String text = QuestionText.trimEnd(question.replaceAll("\\s+", ""), "?!.。？")
                .replaceFirst("(?i)^mcp(?:도구)?(?:로|으로|를써서|를사용해서)", "")
                .replaceFirst("^(?:지금|현재)?(?:내|나의|제)?", "");
        if (INBOX.matcher(text).matches()) return new Intent(UNREAD, Map.of());
        // 이름은 방 식별자로 쓰지 않아요. 동명이인도 목록에서 직접 구분해요.
        // 받은 답장을 어디서 보는지 묻는 안내 질문은 작성 창을 열지 않아요.
        boolean compose = (text.contains("답장") || text.contains("답변초안"))
                && !FIND_REPLY.matcher(text).find()
                && !text.matches(".*(?:방법|사용법|기능|끄는법|어떻게해|하지마|하지말아줘)요?");
        if (compose || text.matches("(?:.+(?:과|와|이랑|랑)(?:나눈)?)?(?:대화|채팅|메시지|메세지)(?:내용|내역|방)?(?:을|를)?"
                + "(?:읽어|보여|확인해)(?:줘요?|주세요|줄래요?)?")) {
            return new Intent(REPLY, Map.of());
        }
        for (var field : READ_CHAT.entrySet()) {
            if (field.getValue().matcher(text).matches()) return new Intent(READ, Map.of("setting", field.getKey()));
        }
        var read = READ_SETTING.matcher(text);
        if (read.matches()) {
            String field = read.group(1) == null ? (read.group(2) == null ? "all" : "chat") : switch (read.group(1)) {
                case "모양", "테마", "화면모드" -> "theme";
                case "표면스타일" -> "surface";
                case "계절효과", "눈효과" -> "season";
                default -> "bubble";
            };
            return new Intent(READ, Map.of("setting", field));
        }
        var background = SET_BACKGROUND.matcher(text);
        if (background.matches()) return change("background", switch (background.group(1)) {
            case "기본" -> "default";
            case "하늘색" -> "sky";
            case "민트", "민트색" -> "mint";
            case "라벤더", "라벤더색" -> "lavender";
            default -> "gray";
        });
        var font = SET_FONT.matcher(text);
        if (font.matches()) return change("font", switch (font.group(1)) {
            case "기본" -> "default";
            case "크게" -> "large";
            default -> "largest";
        });
        var preview = SET_PREVIEW.matcher(text);
        if (preview.matches()) return change("preview", "켜".equals(preview.group(1)) ? "on" : "off");
        var theme = THEME.matcher(text);
        if (theme.matches()) return change("theme", switch (theme.group(1)) {
            case "다크" -> "dark";
            case "라이트" -> "light";
            default -> "system";
        });
        if (STOP_SNOW.matcher(text).matches()) return change("season", "off");
        var toggle = TOGGLE.matcher(text);
        if (toggle.matches()) {
            boolean on = "켜".equals(toggle.group(2));
            return switch (toggle.group(1)) {
                case "다크모드" -> change("theme", on ? "dark" : "light");
                case "리퀴드글래스", "글래스" -> change("surface", on ? "glass" : "standard");
                default -> change("season", on ? "on" : "off");
            };
        }
        var surface = SURFACE.matcher(text);
        if (surface.matches() && (!"기본".equals(surface.group(1)) || text.startsWith("표면"))) {
            return change("surface", "기본".equals(surface.group(1)) ? "standard" : "glass");
        }
        var color = BUBBLE.matcher(text);
        return color.matches() ? change("bubble", COLORS.get(color.group(1))) : null;
    }

    private static Intent change(String field, String value) {
        return new Intent(CHANGE, Map.of("setting", field, "value", value));
    }

    static TurnResult settings(Member member, String field, String value) {
        if (member == null || member.getId() == null || !SETTINGS.contains(field)) throw aiUnavailable();
        if (value == null) return TurnResult.note("이 브라우저의 설정이에요.")
                .withControls(new Controls("read", field, null, 0));
        if (!OPTIONS.getOrDefault(field, List.of()).contains(value)) throw aiUnavailable();
        return TurnResult.note("이 브라우저에서 다음 설정을 바꿀까요?")
                .withControls(new Controls("change", field, value, System.currentTimeMillis() + Duration.ofMinutes(5).toMillis()));
    }

    static TurnResult unread(Member member, ChatService chats, ReservationNotificationService notifications) {
        if (member == null || member.getId() == null || chats == null || notifications == null) throw aiUnavailable();
        long messages = chats.totalUnreadCount(member);
        long notices = notifications.unread(member);
        String text = messages == 0 && notices == 0 ? "안 읽은 메시지와 예약 알림이 없어요."
                : "안 읽은 메시지 " + messages + "개, 예약 알림 " + notices + "개가 있어요.";
        return TurnResult.note(text).withControls(new Controls("unread", null, null, 0));
    }

    static TurnResult chooseReply(Member member) {
        if (member == null || member.getId() == null) throw aiUnavailable();
        return TurnResult.note("대화를 선택하면 이 기기에서 최근 내용을 보고 답장 초안을 만들어요. 확인한 뒤에만 보내요.")
                .withControls(new Controls("reply", null, null, 0));
    }
}
