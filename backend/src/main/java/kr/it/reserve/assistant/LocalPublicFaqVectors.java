package kr.it.reserve.assistant;

import java.util.List;
import java.util.Optional;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalEmbeddingVectors.cosine;
import static kr.it.reserve.assistant.PublicFaqVectorIndex.Prepared;

/** 현재 발행 FAQ의 제목과 예문만 벡터화하고 원문은 발행본에서 읽어요. */
final class LocalPublicFaqVectors implements PublicFaqVectorIndex.Source {
    private static final double MIN_RETRIEVAL = 0.80;
    private static final double MIN_PARAPHRASE = 0.40;
    private static final double MAX_INTENT_GAP = 0.06;
    private static final double MIN_KEYWORD_SCORE = 0.75;
    private static final double MIN_KEYWORD_LEAD = 0.035;
    private static final Pattern PLACE_PREFIX = Pattern.compile("^(?:매장|가게|업체|업소)(?:에서는|에서|에선|의)\\s+");
    private static final Pattern LOCATION = Pattern.compile("어디|(?:어느|어떤)(?:화면|메뉴|페이지)");
    private final LocalStoreEmbeddingWorker worker;
    private final List<PublicHelp.Article> articles;
    private final PublicHelp help;
    private final LocalFaqIndexBatch batch = new LocalFaqIndexBatch();
    private final LocalFaqQdrant qdrant;
    private final LocalFaqFeatures features;
    private final LongSupplier clock;
    private volatile Published active;

    record Example(int article, String version, float[] vector) {}
    private record Published(LocalFaqTool tool, LocalFaqCache cache) {}

    static String version(PublicHelp.Article article, String text) {
        return PublicFaqVectorIndex.documentId(String.join("\n", LocalStoreEmbeddingWorker.MODEL_VERSION,
                article.id(), article.searchText(), text));
    }

    LocalPublicFaqVectors(LocalStoreEmbeddingWorker worker, PublicHelp help, LocalFaqQdrant qdrant,
                          LocalFaqFeatures features, LongSupplier clock) {
        this.worker = worker;
        this.articles = help.articles();
        this.help = help;
        this.features = features;
        this.clock = clock;
        this.qdrant = features.qdrant() ? qdrant : null;
    }

    @Override
    public Prepared prepare(boolean reindex) {
        if (articles.isEmpty()) return new Prepared(false, false);
        if (active != null && !reindex && !batch.pending()) return new Prepared(true, false);
        var built = batch.build(worker, articles);
        var keywords = features.hybrid() ? new LocalHybridSearch(articles.stream().map(article -> String.join(" ", article.searchText(),
                String.join(" ", article.keywords()), String.join(" ", article.subjects()),
                String.join(" ", article.aliases()))).toList()) : null;
        var tool = new LocalFaqTool(help, question -> retrieve(question, built, keywords));
        var next = new Published(tool, features.cache() ? new LocalFaqCache(articles, clock) : null);
        LocalFaqIndexBatch.checkRunning();
        if (qdrant != null) qdrant.publish(built);
        LocalFaqIndexBatch.checkRunning();
        active = next;
        batch.reset();
        return new Prepared(true, true);
    }

    Optional<PublicHelp.Article> cached(String question) {
        var current = active;
        return current == null || current.cache() == null ? Optional.empty() : current.cache().find(question);
    }

    @Override
    public Optional<PublicHelp.Article> find(PublicFaqQuery question) {
        var current = active;
        if (current == null) return Optional.empty();
        var answer = current.tool().find(question);
        if (current.cache() != null) answer.ifPresent(article -> current.cache().put(question, article));
        return answer;
    }

    private Optional<PublicHelp.Article> retrieve(PublicFaqQuery question, List<Example> hits, LocalHybridSearch keywords) {
        var text = PublicHelp.normalize(question.text());
        var intents = articles.stream().filter(article -> article.describesIntent(text)).limit(2).toList();
        if (intents.size() > 1) return Optional.empty();
        var target = intents.isEmpty() ? question.topic() : intents.getFirst();
        // 짧은 한국어 문장은 서로 다른 주제도 가까워서 의미 점수만으로는 답을 정하지 않아요.
        if (target == null || !articles.contains(target) || !question.covers(target)
                || question.topic() != null && !question.topic().equals(target)) return Optional.empty();

        String searchText = searchText(question.text(), target);
        var vector = LocalEmbeddingVectors.embed(worker, List.of(searchText)).getFirst();
        double[] remote;
        try {
            remote = qdrant == null ? null : qdrant.scores(vector, hits).orElse(null);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("FAQ retrieval interrupted");
        }
        double[] dense = new double[articles.size()];
        int selected = articles.indexOf(target);
        int split = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
        double matched = -1;
        double alternative = -1;
        for (int i = 0; i < hits.size(); i++) {
            var example = hits.get(i);
            if (remote != null && example.article() != selected) {
                alternative = Math.max(alternative, remote[i]);
                dense[example.article()] = Math.max(dense[example.article()], remote[i]);
                continue;
            }
            double retrieval = cosine(vector, example.vector(), 0, split);
            double paraphrase = cosine(vector, example.vector(), split, vector.length);
            double score = (retrieval + paraphrase) / 2;
            dense[example.article()] = Math.max(dense[example.article()], score);
            if (example.article() != selected) alternative = Math.max(alternative, score);
            else if (retrieval >= MIN_RETRIEVAL && paraphrase >= MIN_PARAPHRASE) matched = Math.max(matched, score);
        }

        boolean supported = intents.isEmpty()
                ? matched >= MIN_KEYWORD_SCORE && matched - alternative >= MIN_KEYWORD_LEAD
                : matched >= 0 && alternative - matched <= MAX_INTENT_GAP;
        if (!supported) return Optional.empty();
        if (keywords == null) return Optional.of(target);
        var ranked = keywords.rank(searchText, dense);
        return ranked.stream().limit(3).filter(index -> index == selected).map(articles::get).findFirst();
    }

    private static String searchText(String question, PublicHelp.Article target) {
        // 장소 부사어가 다른 주제로 잡혀도 원문에서 확인한 주어와 의도가 그대로 남을 때만 검색어를 정리해요.
        var place = PLACE_PREFIX.matcher(question);
        boolean prefix = place.find();
        var focus = prefix ? question.substring(place.end()) : question;
        var normalized = PublicHelp.normalize(focus);
        if (!target.describesIntent(normalized)) return question;
        // 제목과 같은 공개 검색어 목록에 있는 주제어끼리만 함께 인코딩해요.
        var subjects = target.subjects().stream().filter(target.keywords()::contains).toList();
        if (subjects.stream().noneMatch(normalized::contains)) return focus;
        var canonical = subjects.stream().filter(target.q()::contains).filter(subject -> !normalized.contains(subject)).findFirst();
        if (prefix) return canonical.map(subject -> focus + " (" + subject + ")").orElse(focus);
        // 장소·시점에 근거가 있고 주제와 동작이 모두 맞으면 제목의 동의어로만 검색해요.
        if (canonical.isEmpty() || !(target.namesLocation() && LOCATION.matcher(normalized).find()
                || target.namesTime() && normalized.contains("언제"))) return question;
        var aliases = subjects.stream().filter(question::contains).toList();
        return aliases.size() == 1 ? question.replace(aliases.getFirst(), canonical.get()) : question;
    }
}
