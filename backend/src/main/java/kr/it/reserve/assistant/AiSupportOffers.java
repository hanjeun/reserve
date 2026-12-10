package kr.it.reserve.assistant;

import kr.it.reserve.chat.dto.ReplyDraftResponse.Topic;
import kr.it.reserve.member.entity.Member;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.regex.Pattern;

/** 로컬 상담에서 접수 전 원문을 현재 로그인 세션에만 잠시 둔다. */
final class AiSupportOffers {
    private static final Duration LIFETIME = Duration.ofMinutes(10);
    private static final int MAX_PENDING = 128;
    private static final Pattern YES = Pattern.compile(
            "(?:(?:네|예|응|그럼|그래)[,，\\s]*)?(?:(?:담당자에게\\s*)?(?:문의(?:를)?\\s*)?접수\\s*)?(?:해\\s*(?:줘요?|주세요|주십시오)|부탁(?:해요|드려요))|네|예|응");
    private static final Pattern NO = Pattern.compile("아니(?:요)?|괜찮아요|됐어요|(?:문의\\s*)?접수하지\\s*마(?:세요)?");
    private final LinkedHashMap<Session, Offer> pending = new LinkedHashMap<>();

    record Offer(UUID id, Topic topic, String question, boolean refund, Instant expiresAt) {}
    private record Session(Long memberId, int authVersion, String id) {}

    synchronized Offer issue(Member member, String sessionId, Topic topic, String question, boolean refund, Instant now) {
        discardExpired(now);
        var session = new Session(member.getId(), member.getAuthVersion(), sessionId);
        pending.remove(session);
        if (pending.size() >= MAX_PENDING) pending.pollFirstEntry();
        var offer = new Offer(UUID.randomUUID(), topic, question, refund, now.plus(LIFETIME));
        pending.put(session, offer);
        return offer;
    }

    synchronized Offer find(Member member, String sessionId, UUID id, Instant now) {
        discardExpired(now);
        Offer offer = pending.get(new Session(member.getId(), member.getAuthVersion(), sessionId));
        return offer != null && offer.id().equals(id) ? offer : null;
    }

    synchronized void forget(Member member, String sessionId, Instant now) {
        discardExpired(now);
        pending.remove(new Session(member.getId(), member.getAuthVersion(), sessionId));
    }

    private void discardExpired(Instant now) {
        pending.values().removeIf(offer -> !offer.expiresAt().isAfter(now));
    }

    static boolean accepts(String question) { return YES.matcher(withoutEndMarks(question)).matches(); }
    static boolean declines(String question) { return NO.matcher(withoutEndMarks(question)).matches(); }

    private static String withoutEndMarks(String question) {
        return question.strip().replaceFirst("[.!。！\\s]+$", "");
    }
}
