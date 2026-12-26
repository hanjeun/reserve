package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import kr.it.reserve.chat.dto.ChatMessageResponse;
import kr.it.reserve.chat.dto.ReplyDraftResponse;
import kr.it.reserve.chat.service.ReplyDraftPolicy;
import kr.it.reserve.chat.service.SupportChatReplyProvider;
import kr.it.reserve.chat.entity.SenderRole;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

@Service
public class SupportReplyDrafts implements SupportChatReplyProvider {
    private static final int MAX_POLICY_QUESTION_LENGTH = 240;
    private static final Pattern POLICY_QUESTION = Pattern.compile("방법|절차|규정|정책|기준|조건|어떻게");

    private final PublicHelp help;
    private final MeterRegistry metrics;

    public SupportReplyDrafts(ObjectMapper mapper, MeterRegistry metrics) {
        this.help = new PublicHelp(mapper);
        this.metrics = metrics;
    }

    @Override
    public ReplyDraftResponse fromChat(List<ChatMessageResponse> messages) {
        Timer.Sample sample = Timer.start(metrics);
        ReplyDraftResponse draft = ReplyDraftResponse.needsReview(null);
        if (!messages.isEmpty()) {
            var latest = messages.getLast();
            if (SenderRole.MEMBER.name().equals(latest.getSenderRole()) && !latest.isHidden()
                    && !latest.isRetracted() && !latest.isExpired()) {
                draft = fromQuestion(latest.getContent(), latest.getId(), null, true);
            }
        }
        return measure(sample, "chat", draft);
    }

    public ReplyDraftResponse fromInquiry(String question, String category, boolean pending, Long memberId, boolean inboundEmail) {
        Timer.Sample sample = Timer.start(metrics);
        ReplyDraftResponse draft = pending
                ? fromQuestion(question, null, category, memberId != null && !inboundEmail)
                : ReplyDraftResponse.needsReview(null);
        return measure(sample, "mail", draft);
    }

    private ReplyDraftResponse fromQuestion(String question, Long messageId, String category, boolean memberRequest) {
        if (question == null || question.isBlank() || question.length() > MAX_POLICY_QUESTION_LENGTH) {
            return ReplyDraftResponse.needsReview(messageId);
        }
        String normalized = PublicHelp.normalize(question);
        var review = SupportTriage.immediateReview(normalized);
        if (review != null) return new ReplyDraftResponse(null, null, null, messageId, review);
        var article = policyArticle(question, normalized).orElse(null);
        if (article != null) return new ReplyDraftResponse(article.a(), article.q(), PublicHelp.SOURCE, messageId);
        return new ReplyDraftResponse(null, null, null, messageId, SupportTriage.suggest(normalized, category, memberRequest));
    }

    private Optional<PublicHelp.Article> policyArticle(String question, String normalized) {
        var exact = help.exactArticle(question);
        if (exact.isPresent()) return exact;

        // 공식 안내 초안으로 증명할 수 없는 개인 상태·실행 요청과 복합 문의는 직접 검토한다.
        if (!POLICY_QUESTION.matcher(normalized).find() || ReplyDraftPolicy.needsManualReview(question)) {
            return Optional.empty();
        }
        return help.uniqueArticle(normalized);
    }

    private ReplyDraftResponse measure(Timer.Sample sample, String channel, ReplyDraftResponse draft) {
        sample.stop(Timer.builder("reserve.support.draft.duration")
                .tags("channel", channel, "outcome", draft.answer() == null ? "needs_review" : "draft")
                .publishPercentileHistogram().register(metrics));
        return draft;
    }
}
