package kr.it.reserve.assistant;

import java.util.regex.Pattern;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Action;
import kr.it.reserve.chat.dto.ReplyDraftResponse.NextStep;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Topic;

final class SupportTriage {
    private static final Pattern RESTRICTION = Pattern.compile("이의신청|재심사|(?:계정|회원|사용자)정지|이용제한|계정차단|정지(?:사유|해주|해줘|를?풀어)");
    private static final Pattern PAYMENT_REVIEW = Pattern.compile("(?:이중|중복)(?:결제|청구|승인)|두번(?:결제|빠졌|승인)|환불(?:상태|진행|계좌|해주|해줘|처리해)|(?:환불액|차감액).{0,10}다르");
    private static final Pattern REPORT = Pattern.compile("신고(?:한|했|건|를접수|를검토|내용을검토|하고싶|를넣|해주)|접수한신고|제재를");
    private static final Pattern UNSPECIFIED = Pattern.compile("(?:예약|신고|광고|계정|결제|가게|장소|서비스)?(?:에대해|관련)?(?:좀)?(?:문의(?:요|해요)?|이상해요|안돼요|오류가나요|궁금해요)");
    private static final Pattern RESERVATION_LOOKUP = Pattern.compile("(?:예약|확정|마감|승인|상태|기록|시간|일자|결제여부|인원).{0,14}(?:확인|조회|알려|봐주|보여)|확정됐|승인됐");
    private static final Pattern OWN_RESERVATION = Pattern.compile("(?:제|내|제가|내가)(?:.{0,12})예약");
    private static final Pattern OTHER_RESERVATION = Pattern.compile("(?:타인|다른(?:사람|이용자|회원)|친구|동료|상대방|가족)(?:.{0,12})예약");
    private static final Pattern RESERVATION_ACTION = Pattern.compile("(?:취소|변경|확정|결제|환불)(?:해주|해줘|시켜|처리해)");
    private static final Pattern PROCEDURE = Pattern.compile("방법|절차|어떻게|기준");

    private SupportTriage() {}

    static NextStep immediateReview(String text) {
        if (RESTRICTION.matcher(text).find()) return review(Topic.ACCOUNT);
        if (PAYMENT_REVIEW.matcher(text).find()) return review(Topic.BILLING);
        if (REPORT.matcher(text).find()) return review(Topic.REPORT);
        return null;
    }

    static NextStep suggest(String text, String category, boolean memberRequest) {
        Topic topic = topic(text, category);
        if (topic == Topic.RESERVATION && RESERVATION_LOOKUP.matcher(text).find()) {
            if (OTHER_RESERVATION.matcher(text).find()) return new NextStep(topic, Action.DECLINE_LOOKUP);
            if (OWN_RESERVATION.matcher(text).find() && !RESERVATION_ACTION.matcher(text).find()) {
                return new NextStep(topic, memberRequest ? Action.OWN_LOOKUP : Action.CLARIFY);
            }
        }
        return UNSPECIFIED.matcher(text).matches() ? new NextStep(topic, Action.CLARIFY) : review(topic);
    }

    static NextStep forLiveChat(String question) {
        String text = PublicHelp.normalize(question);
        var review = immediateReview(text);
        if (review != null) return review;
        var next = suggest(text, null, true);
        if (next.action() == Action.OWN_LOOKUP && PROCEDURE.matcher(text).find()) return null;
        return next.action() == Action.STAFF_REVIEW || next.topic() == Topic.GENERAL ? null : next;
    }

    static Topic topic(String question) {
        return topic(PublicHelp.normalize(question), null);
    }

    private static Topic topic(String text, String category) {
        if (text.contains("사업자") || text.contains("장소등록") || text.contains("가게등록") || text.contains("매장등록")) return Topic.REGISTRATION;
        if (text.contains("신고")) return Topic.REPORT;
        if (text.contains("광고")) return Topic.ADVERTISING;
        if (text.contains("예약")) return Topic.RESERVATION;
        if (text.contains("환불") || text.contains("결제")) return Topic.BILLING;
        if (text.contains("계정")) return Topic.ACCOUNT;
        return switch (category == null ? "" : category) {
            case "AD" -> Topic.ADVERTISING;
            case "RESERVATION" -> Topic.RESERVATION;
            case "REFUND", "PAYMENT" -> Topic.BILLING;
            case "ACCOUNT" -> Topic.ACCOUNT;
            default -> Topic.GENERAL;
        };
    }

    private static NextStep review(Topic topic) {
        return new NextStep(topic, Action.STAFF_REVIEW);
    }
}
