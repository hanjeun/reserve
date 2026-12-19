package kr.it.reserve.assistant;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;

final class PublicHelp {
    static final String SOURCE = "https://reserve.it.kr/#section-faq";
    private static final Pattern CITATION = Pattern.compile("\\[\\[faq:([^]\\r\\n]*)]]");
    private static final Pattern IGNORE = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final List<String> HELP_CUES = List.of("어떻게", "방법", "절차", "조건", "정책", "규정", "기준", "수단",
            "언제작성", "언제쓸", "언제확정", "언제승인", "얼마나걸", "걸리나요", "걸려요", "할수", "쓸수",
            "가능한가", "되나요", "없으면", "안보여", "안나와", "도움말", "faq");
    private static final List<String> FOLLOWUP = List.of("자세히", "자세하게", "구체적", "더알려", "예를들", "예시도", "다시설명");
    private static final Pattern CONTEXT_FOLLOWUP = Pattern.compile("^(?:그럼|그러면|그렇다면|그래도|그런경우|이경우|그때|이때|그건|그거)");
    private static final Pattern CORRECTED = Pattern.compile("말고|아니고|아니라");
    private static final Pattern CORRECTION_PREFIX = Pattern.compile("^(?:아니요?|아놔)");
    private static final Pattern WRITING = Pattern.compile("다듬|고쳐써|글쓰기|예문|문구|초안|문장.{0,9}(?:써|쓰|바꿔|부드럽|정중|정리)");
    private static final Pattern AMBIGUOUS_JOIN = Pattern.compile("^(?:아니)?(?:가게|매장)?입점(?:이요|요|은|하려면|어떻게|방법|절차|알려줘|이뭐야)*$");
    private static final List<String> PAYMENT_TERMS = List.of("결제", "환불", "지불", "위약금", "예약금", "보증금", "취소수수료", "노쇼", "청구", "수수료");
    private final List<Article> articles;
    private final Map<String, List<Article>> publishedQuestions = new HashMap<>();

    PublicHelp(ObjectMapper mapper) {
        try (var stream = new ClassPathResource("chat/ai/publicFaq.json").getInputStream()) {
            articles = List.copyOf(mapper.readValue(stream, new TypeReference<List<Article>>() {}));
            for (var article : articles) {
                Stream.concat(Stream.of(article.q()), article.searchQuestions().stream())
                        .map(PublicHelp::normalize).distinct()
                        .forEach(text -> publishedQuestions.computeIfAbsent(text, ignored -> new ArrayList<>()).add(article));
            }
        } catch (IOException error) {
            throw new IllegalStateException("Public FAQ resource is unavailable", error);
        }
    }

    record Article(String id, String q, String a, List<String> keywords, List<String> searchQuestions,
                   List<String> subjects, List<String> intents, List<String> aliases) {
        Article {
            aliases = aliases == null ? List.of() : aliases.stream().map(PublicHelp::normalize).toList();
        }
        String searchText() {
            return q + "\n" + String.join("\n", searchQuestions) + "\n" + a;
        }

        boolean describesIntent(String normalized) {
            return subjects.stream().map(PublicHelp::normalize).anyMatch(normalized::contains)
                    && intents.stream().map(PublicHelp::normalize).anyMatch(normalized::contains);
        }

        int score(String query) {
            if (query.contains(normalize(q))) return 100;
            int score = keywords.stream().map(PublicHelp::normalize).filter(query::contains).mapToInt(String::length).sum();
            return score + (registrationTopic() && describesIntent(query) ? 8 : 0);
        }
        boolean registrationTopic() { return "store-registration".equals(id) || "missing-store".equals(id); }
        HelpSource source() { return new HelpSource(q, SOURCE); }
        boolean paymentTerms() { return "payment".equals(id) || "cancel".equals(id); }
    }

    List<Article> forQuestion(String question, PreviousTurn previous) {
        String query = currentSubject(question);
        if (WRITING.matcher(query).find() && !mentionsPayment(query)) return List.of();
        if (mentionsPayment(query)) return search(query);
        if (HELP_CUES.stream().anyMatch(query::contains) || articles.stream().anyMatch(a -> a.registrationTopic() && a.score(query) > 0)) {
            var matches = search(query);
            if (!matches.isEmpty()) return matches;
        }
        if (previous != null && !query.startsWith("아니") && FOLLOWUP.stream().anyMatch(query::contains)) {
            String prior = normalize(previous.question());
            if (mentionsPayment(prior)) return search(prior);
            if (HELP_CUES.stream().anyMatch(prior::contains)) return search(prior);
        }
        return List.of();
    }

    Optional<TurnResult> exactAnswer(String question, PreviousTurn previous) {
        String normalized = currentSubject(question);
        if (previous == null && AMBIGUOUS_JOIN.matcher(normalized).matches()) return Optional.of(joinClarification());
        String terms = PublicFaqQuery.registrationTerms(normalized, previous == null ? "" : currentSubject(previous.question()));
        if (!terms.isEmpty() && PublicFaqQuery.onlyRegistrationDetail(normalized)
                && articles.stream().noneMatch(article -> PublicFaqQuery.coversDetails(terms, article))) {
            return Optional.of(TurnResult.note("공개된 가게 등록 안내에서 질문하신 조건까지는 확인할 수 없어요. 페이지 아래 문의하기에서 확인해주세요."));
        }
        return exactArticle(question).map(article -> excerpts(List.of(article)));
    }

    boolean isPublishedQuestion(String normalized) {
        return publishedQuestions.containsKey(normalized);
    }

    Optional<Article> exactArticle(String question) {
        // 서로 다른 원문에 같은 검색 예문이 있으면 문서 순서로 결정하지 않아요.
        var matches = publishedQuestions.get(normalize(question));
        if (matches != null) return matches.size() == 1 ? Optional.of(matches.getFirst()) : Optional.empty();
        String alias = CORRECTION_PREFIX.matcher(currentSubject(question)).replaceFirst("");
        // 등록비·심사 기한 등 추가 조건이 붙으면 별칭 전체가 일치하지 않아 근거 검사를 거친다.
        return articles.stream().filter(article -> article.aliases().contains(alias)).findFirst();
    }

    List<Article> articles() { return articles; }

    String directory() {
        return articles.stream().map(a -> a.id() + " = " + a.q()).collect(Collectors.joining("\n"));
    }

    private static String currentSubject(String question) {
        // 사용자가 앞의 해석을 취소한 경우 새로 지정한 주제를 검색한다.
        String[] parts = CORRECTED.split(normalize(question), -1);
        return parts[parts.length - 1];
    }

    private static TurnResult joinClarification() {
        return TurnResult.note("직접 운영할 가게를 등록하시려는 건가요, 아니면 찾는 가게의 입점을 요청하시려는 건가요?");
    }

    List<Article> matchingTopics(String normalized) {
        return articles.stream().filter(article -> article.score(normalized) > 0).limit(2).toList();
    }

    Optional<Article> uniqueArticle(String normalized) {
        var matches = matchingTopics(normalized);
        return matches.size() == 1 && PublicFaqQuery.coversDetails(normalized, matches.getFirst())
                ? Optional.of(matches.getFirst()) : Optional.empty();
    }

    private static boolean mentionsPayment(String query) {
        return PAYMENT_TERMS.stream().anyMatch(query::contains);
    }

    static boolean requiresVerification(String question, PreviousTurn previous, List<Article> evidence) {
        if (!evidence.isEmpty()) return true;
        String query = currentSubject(question);
        if (mentionsService(query) || mentionsPayment(query)) return true;
        if (previous == null || !(CONTEXT_FOLLOWUP.matcher(query).find() || FOLLOWUP.stream().anyMatch(query::contains))) return false;
        String prior = currentSubject(previous.question());
        return mentionsService(prior) || mentionsPayment(prior);
    }

    private static boolean mentionsService(String query) {
        return (query.contains("리저브") || query.contains("reserve") || query.contains("입점") || PublicFaqQuery.refersToRegistration(query))
                && !WRITING.matcher(query).find() && !query.contains("게시글") && !query.contains("피드");
    }

    TurnResult lookup(String query) {
        var selected = articles.stream().filter(a -> a.id().equals(query.strip())).findFirst();
        if (selected.isPresent()) return excerpts(List.of(selected.get()));
        String normalized = currentSubject(query);
        if (AMBIGUOUS_JOIN.matcher(normalized).matches()) return joinClarification();
        var matches = search(normalized);
        if (matches.isEmpty()) return TurnResult.note("이 내용은 RESERVE 공개 FAQ에서 찾지 못했어요.");
        return excerpts(matches);
    }

    private List<Article> search(String normalized) {
        boolean payment = mentionsPayment(normalized);
        return articles.stream().filter(article -> (!payment || article.paymentTerms()) && article.score(normalized) > 0
                        && PublicFaqQuery.coversDetails(normalized, article))
                .sorted(Comparator.comparingInt((Article article) -> article.score(normalized)).reversed())
                .limit(2).toList();
    }

    static String context(List<Article> evidence) {
        if (evidence.isEmpty()) return "";
        return evidence.stream().map(article -> "[[faq:" + article.id() + "]] " + article.q() + " " + article.a())
                .collect(Collectors.joining("\n", "\n공개 FAQ\n", ""));
    }

    static TurnResult answer(String text, List<Article> evidence) {
        return answer(text, evidence, !evidence.isEmpty());
    }

    static TurnResult answer(String text, List<Article> evidence, boolean requiresVerification) {
        return answer(text, evidence, requiresVerification, false);
    }

    static TurnResult answer(String text, List<Article> evidence, boolean requiresVerification, boolean continuing) {
        if (requiresVerification && evidence.isEmpty()) return TurnResult.note("이 내용은 RESERVE 공개 FAQ에서 확인할 수 없어요.");
        var marker = CITATION.matcher(text);
        var cited = new ArrayList<Article>();
        while (marker.find()) {
            String id = marker.group(1);
            var article = evidence.stream().filter(candidate -> candidate.id().equals(id)).findFirst();
            if (article.isEmpty()) return TurnResult.note("이 답변의 근거를 공개 안내에서 확인할 수 없어요.");
            if (!cited.contains(article.get())) cited.add(article.get());
        }
        if (requiresVerification && (cited.isEmpty() || withoutCitations(text).isBlank())) {
            return TurnResult.note("이 답변의 근거를 공개 안내에서 확인할 수 없어요.");
        }
        if (!cited.isEmpty()) return excerpts(cited);
        String cleaned = CITATION.matcher(text).replaceAll("");
        return citedAnswer(continuing ? cleaned.stripTrailing() : cleaned.strip(), cited);
    }

    static String withoutCitations(String text) {
        return CITATION.matcher(text).replaceAll("").strip();
    }

    static TurnResult excerpts(List<Article> articles) {
        return citedAnswer(articles.stream().map(Article::a).collect(Collectors.joining("\n\n")), articles);
    }

    private static TurnResult citedAnswer(String text, List<Article> articles) {
        return new TurnResult(false, List.of(), List.of(), text, List.of(), articles.stream().map(Article::source).toList());
    }

    static String normalize(String text) {
        return IGNORE.matcher(Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)).replaceAll("");
    }
}
