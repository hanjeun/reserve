package kr.it.reserve.assistant;

import kr.it.reserve.chat.dto.ChatIntroResponse.ReplySource;
import kr.it.reserve.chat.service.StoreReplyMatcher;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.http.HttpStatus;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

public final class StoreAiSemanticSearch implements StoreReplyMatcher {
    private static final Logger LOG = LoggerFactory.getLogger(StoreAiSemanticSearch.class);
    private static final int CACHE_SIZE = 256;
    private static final int QUERY_CACHE_SIZE = 128;
    private static final Duration QUERY_TTL = Duration.ofMinutes(3);
    private static final double MIN_SCORE = 0.75;
    private static final double MIN_LEAD = 0.10;
    private static final double LOCAL_MIN_RETRIEVAL = 0.83;
    private static final double LOCAL_MIN_PARAPHRASE = 0.52;
    private static final double LOCAL_MIN_EVIDENCE = 0.845;
    private static final double LOCAL_MIN_LEAD = 0.025;
    private static final Duration RETRY_DELAY = Duration.ofMinutes(2);
    private static final Pattern WORD_BREAK = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final Pattern PARTICLE = Pattern.compile("(?<=[가-힣]{2})(?:으로|에서|까지|부터|에게|하고|랑|와|과|은|는|이|가|을|를|에|도|로)$");
    private static final Set<String> COMMON_WORDS = Set.of("안내", "어디", "어디서", "어디로", "어떻게", "혹시", "가능",
            "가능한", "궁금해요", "있나요", "되나요", "돼요", "하면", "주세요", "가게", "매장", "공방", "건물", "방문", "수업",
            "같이", "함께", "데리고");

    private record StoreEvidence(long storeId, String digest) { }
    private record QueryKey(long storeId, String digest) { }
    private record CachedQuery(float[] vector, Instant expiresAt) { }

    private final EmbeddingModel embeddings;
    private final LocalAiTurnLimits limits;
    private final ReentrantLock searchLock = new ReentrantLock();
    private Instant retryAfter = Instant.EPOCH;
    private final Map<StoreEvidence, float[]> vectors = new LinkedHashMap<>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<StoreEvidence, float[]> eldest) {
            return size() > CACHE_SIZE;
        }
    };
    private final Map<QueryKey, CachedQuery> queries = new LinkedHashMap<>(16, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<QueryKey, CachedQuery> eldest) {
            return size() > QUERY_CACHE_SIZE;
        }
    };

    StoreAiSemanticSearch(EmbeddingModel embeddings, LocalAiTurnLimits limits) {
        this.embeddings = embeddings;
        this.limits = limits;
    }

    @Override
    public boolean onDevice() {
        return limits == null;
    }

    @Override
    public ReplySource find(long memberId, long storeId, String question, List<ReplySource> candidates) {
        if (candidates.isEmpty() || (!onDevice() && !limits.configured())) return null;
        if (!searchLock.tryLock()) throw ResourceLimitException.exceeded("AI 답변 미리보기", 2_000);
        try {
            if (Instant.now().isBefore(retryAfter)) throw unavailable();
            if (onDevice()) return search(storeId, question, candidates, () -> { });
            var requestId = UUID.randomUUID();
            Runnable release = limits.acquire(memberId, requestId);
            try {
                return search(storeId, question, candidates, () -> limits.reserveProvider(memberId, requestId));
            } finally {
                release.run();
            }
        } finally {
            searchLock.unlock();
        }
    }

    private ReplySource search(long storeId, String question, List<ReplySource> candidates, Runnable reserveEmbedding) {
        var texts = new LinkedHashMap<StoreEvidence, String>();
        var titles = candidates.stream().map(source -> collect(texts, storeId, source.question())).toList();
        // 답변 본문은 이 서버의 ONNX 워커에서만 임베딩한다.
        var evidence = onDevice() ? candidates.stream().map(source -> collect(texts, storeId, source.question() + " " + source.answer())).toList()
                : List.<StoreEvidence>of();
        var current = new HashMap<StoreEvidence, float[]>();
        for (var key : texts.keySet()) {
            var vector = vectors.get(key);
            if (vector != null) current.put(key, vector);
        }
        var missing = texts.keySet().stream().filter(key -> !current.containsKey(key)).toList();
        // 손님 질문 원문을 저장하지 않고 가게별 벡터만 잠시 재사용한다.
        var queryKey = new QueryKey(storeId, digest(question));
        var cached = queries.get(queryKey);
        boolean needsQuery = cached == null || !cached.expiresAt().isAfter(Instant.now());
        float[] queryVector = needsQuery ? null : cached.vector();
        if (needsQuery || !missing.isEmpty()) {
            reserveEmbedding.run();
            var inputs = new ArrayList<String>();
            if (needsQuery) inputs.add(question);
            missing.forEach(key -> inputs.add(texts.get(key)));
            var result = embedBatches(inputs).iterator();
            if (needsQuery) {
                queryVector = result.next();
                queries.put(queryKey, new CachedQuery(queryVector, Instant.now().plus(QUERY_TTL)));
            }
            for (var key : missing) current.put(key, result.next());
            vectors.putAll(current);
        }

        double best = -1;
        double second = -1;
        int bestIndex = -1;
        var questionWords = onDevice() ? words(question) : Set.<String>of();
        for (int i = 0; i < candidates.size(); i++) {
            var heading = current.get(titles.get(i));
            double score = onDevice() ? localScore(queryVector, heading, current.get(evidence.get(i)), questionWords, texts.get(evidence.get(i)))
                    : cosine(queryVector, heading, 0, queryVector.length);
            if (score > best) {
                second = best;
                best = score;
                bestIndex = i;
            } else {
                second = Math.max(second, score);
            }
        }
        double minimumScore = onDevice() ? 0 : MIN_SCORE;
        double minimumLead = onDevice() ? LOCAL_MIN_LEAD : MIN_LEAD;
        if (best < minimumScore || best - second < minimumLead) return null;
        var selected = candidates.get(bestIndex);
        return onDevice() && conflicts(selected, current.get(titles.get(bestIndex)), candidates, titles, current) ? null : selected;
    }

    private static StoreEvidence collect(Map<StoreEvidence, String> texts, long storeId, String text) {
        var key = new StoreEvidence(storeId, digest(text));
        texts.putIfAbsent(key, text);
        return key;
    }

    private List<float[]> embedBatches(List<String> inputs) {
        if (!onDevice() || inputs.size() <= LocalStoreEmbeddingWorker.MAX_BATCH) return embed(inputs);
        var result = new ArrayList<float[]>(inputs.size());
        for (int start = 0; start < inputs.size(); start += LocalStoreEmbeddingWorker.MAX_BATCH) {
            result.addAll(embed(inputs.subList(start, Math.min(inputs.size(), start + LocalStoreEmbeddingWorker.MAX_BATCH))));
        }
        return result;
    }

    private List<float[]> embed(List<String> inputs) {
        try {
            var result = embeddings.embed(inputs);
            int dimensions = embeddings.dimensions();
            if (result.size() != inputs.size() || result.stream().anyMatch(vector -> !validVector(vector, dimensions))) {
                throw new IllegalStateException("Invalid store AI embeddings");
            }
            return result;
        } catch (RuntimeException failure) {
            retryAfter = Instant.now().plus(RETRY_DELAY);
            LOG.warn("Store AI embeddings paused: type={}", failure.getClass().getSimpleName());
            throw unavailable();
        }
    }

    private static String digest(String question) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(question.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("SHA-256 unavailable", failure);
        }
    }

    private static double localScore(float[] query, float[] title, float[] evidence, Set<String> questionWords, String source) {
        int split = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
        double retrieval = cosine(query, title, 0, split);
        double paraphrase = cosine(query, title, split, query.length);
        double titleScore = retrieval >= LOCAL_MIN_RETRIEVAL && paraphrase >= LOCAL_MIN_PARAPHRASE ? (retrieval + paraphrase) / 2 : -1;
        double document = cosine(query, evidence, 0, split);
        double documentParaphrase = cosine(query, evidence, split, query.length);
        long shared = words(source).stream().filter(questionWords::contains).count();
        double bodyScore = document >= LOCAL_MIN_EVIDENCE && (shared > 0 || documentParaphrase >= LOCAL_MIN_PARAPHRASE)
                ? (document + Math.max(paraphrase, documentParaphrase)) / 2 : -1;
        return Math.max(titleScore, bodyScore) + Math.min(shared, 2) * 0.10;
    }

    private static Set<String> words(String text) {
        return Arrays.stream(WORD_BREAK.split(Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)))
                .map(word -> PARTICLE.matcher(word).replaceFirst(""))
                .filter(word -> word.length() >= 2 && !COMMON_WORDS.contains(word))
                .collect(Collectors.toSet());
    }

    private static boolean conflicts(ReplySource selected, float[] vector, List<ReplySource> candidates,
                                     List<StoreEvidence> keys, Map<StoreEvidence, float[]> current) {
        int split = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
        for (int i = 0; i < candidates.size(); i++) {
            if (selected.answer().equals(candidates.get(i).answer())) continue;
            var comparison = current.get(keys.get(i));
            double retrieval = cosine(vector, comparison, 0, split);
            double paraphrase = cosine(vector, comparison, split, vector.length);
            if ((retrieval >= 0.85 && paraphrase >= 0.62)
                    || (retrieval >= LOCAL_MIN_RETRIEVAL && paraphrase >= 0.72)) return true;
        }
        return false;
    }

    private static ChatException unavailable() {
        return new ChatException("AI 답변 검색이 지연되고 있어요. 잠시 후 다시 시도해주세요.", HttpStatus.SERVICE_UNAVAILABLE);
    }

    private boolean validVector(float[] vector, int dimensions) {
        if (vector == null || vector.length != dimensions) return false;
        if (!onDevice()) return hasSignal(vector, 0, dimensions);
        // 한쪽 모델의 영벡터도 후보 간 점수차와 충돌 판정을 무효화해요.
        int split = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
        return dimensions == split * 2 && hasSignal(vector, 0, split) && hasSignal(vector, split, dimensions);
    }

    private static boolean hasSignal(float[] vector, int start, int end) {
        boolean nonzero = false;
        for (int i = start; i < end; i++) {
            if (!Float.isFinite(vector[i])) return false;
            nonzero |= vector[i] != 0;
        }
        return nonzero;
    }

    private static double cosine(float[] left, float[] right, int start, int end) {
        double product = 0;
        double leftSquared = 0;
        double rightSquared = 0;
        for (int i = start; i < end; i++) {
            double a = left[i];
            double b = right[i];
            product += a * b;
            leftSquared += a * a;
            rightSquared += b * b;
        }
        return product / Math.sqrt(leftSquared * rightSquared);
    }
}
