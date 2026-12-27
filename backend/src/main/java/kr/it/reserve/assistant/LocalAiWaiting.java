package kr.it.reserve.assistant;

import kr.it.reserve.member.entity.Member;
import kr.it.reserve.waiting.dto.MyWaitingResponse;
import kr.it.reserve.waiting.entity.WaitingStatus;
import kr.it.reserve.waiting.service.CustomerWaitingService;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

final class LocalAiWaiting {
    private static final int LIMIT = 5;
    private static final String WHEN = "(?:지금|현재|아직)?";
    private static final String RANK = "몇(?:번째|번|등)(?:야|이야|죠|이죠|지|인지|인가요|이에요|예요|에요)?";
    private static final String TEAMS_AHEAD = "몇팀(?:이나|이)?(?:남았(?:어|어요|죠|나요|지|는지)|남은지|있(?:어|어요|나요|는지)|이야|이에요|인지)?";
    private static final String LOOK_UP = "(?:[을를이가은는]?(?:좀)?(?:(?:알려|보여|확인해|조회해)(?:줘|줘요|주세요|줄래|줄래요|줄수있어(?:요)?)|조회|확인|어때(?:요)?|어떻게(?:돼(?:요)?|됐어(?:요)?)))?";
    private static final Pattern PERSONAL_QUESTION = Pattern.compile("(?:혹시)?" + WHEN + "(?:"
            + "(?:내|제)(?:가(?:신청|접수|등록)한)?(?:웨이팅|대기)(?:은|는|이|가)?" + WHEN
            + "(?:현황|상태|목록|차례|(?:순서|순번|번호)(?:[이가은는]?" + RANK + ")?|" + RANK
            + "|(?:앞에)?" + TEAMS_AHEAD + "|호출(?:됐|되었)(?:어|어요|나요|는지))?"
            + "|(?:(?:나|저)(?:는)?|내가|제가)" + WHEN + "(?:웨이팅|대기)?" + RANK
            + "|(?:내|제)앞(?:에)?(?:대기(?:가)?)?" + WHEN + TEAMS_AHEAD + ")" + LOOK_UP);
    private static final Pattern WAITING_ACTION = Pattern.compile("(?:웨이팅|대기)(?:을|를)?(?:접수|등록|신청|걸어|취소|취소하지마|취소하지말아)"
            + "(?:해)?(?:줘요?|주세요|줄래요?|하고싶어요?)?[?？!.]*$");

    private LocalAiWaiting() {}

    static boolean isPersonalQuestion(String question) {
        return question != null && PERSONAL_QUESTION.matcher(PublicHelp.normalize(question)).matches();
    }

    static TurnResult actionGuide(String question) {
        String text = PublicHelp.normalize(question);
        if (!WAITING_ACTION.matcher(text).find()) return null;
        return TurnResult.note(text.contains("취소")
                ? "웨이팅을 취소하지 않았어요. 내 예약의 ‘웨이팅’에서 접수 내역을 확인한 뒤 직접 취소해 주세요."
                : "웨이팅은 가게 화면에서 인원과 개인정보 제공 안내를 확인한 뒤 접수해 주세요. 현장 접수는 가게의 QR이 필요해요.").forMember();
    }

    static TurnResult mine(CustomerWaitingService waiting, Member member) {
        var lines = new ArrayList<String>(LIMIT);
        // 본인 목록의 전체 상태에는 오늘 끝난 접수도 있어 활성 상태를 각각 조회해요.
        for (WaitingStatus status : List.of(WaitingStatus.CALLED, WaitingStatus.WAITING)) {
            int remaining = LIMIT - lines.size();
            if (remaining == 0) break;
            waiting.mine(member, 0, remaining, "", status.name(), "recent").stream()
                    .filter(row -> row.entry().status() == status)
                    .limit(remaining)
                    .map(LocalAiWaiting::line)
                    .forEach(lines::add);
        }
        String message = lines.isEmpty() ? "지금 대기 중이거나 호출된 웨이팅이 없어요." : String.join("\n", lines);
        String limitNotice = lines.size() == LIMIT ? "호출된 접수부터 최대 5건을 표시했어요. " : "";
        return new TurnResult(false, List.of(), List.of(), message + "\n\n" + limitNotice + "내 예약의 ‘웨이팅’에서 최신 상태를 확인할 수 있어요.").forMember();
    }

    private static String line(MyWaitingResponse row) {
        String store = row.storeName().replaceAll("\\s+", " ").strip();
        if (row.entry().status() == WaitingStatus.CALLED) return store + " · 호출됐어요.";
        return store + " · 대기 중 · 앞에 " + row.teamsAhead() + "팀이 있어요.";
    }
}
