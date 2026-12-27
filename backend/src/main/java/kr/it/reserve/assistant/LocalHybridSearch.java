package kr.it.reserve.assistant;

import org.apache.lucene.analysis.ko.KoreanAnalyzer;
import org.apache.lucene.analysis.tokenattributes.CharTermAttribute;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;

/** 가게별 소수 문답은 디스크 색인 없이 형태소 빈도만 비교해요. */
final class LocalHybridSearch {
    private static final double K1 = 1.2;
    private static final double B = 0.75;
    private static final int RRF_K = 60;
    private record Document(Map<String, Integer> counts, int length) { }
    private final List<Document> documents;
    private final Map<String, Integer> frequency = new HashMap<>();
    private final double average;

    LocalHybridSearch(List<String> texts) {
        try (var analyzer = new KoreanAnalyzer()) {
            documents = texts.stream().map(text -> terms(analyzer, text)).toList();
        }
        for (var doc : documents) doc.counts().keySet().forEach(word -> frequency.merge(word, 1, Integer::sum));
        average = documents.stream().mapToInt(Document::length).average().orElse(0);
    }

    private static Document terms(KoreanAnalyzer analyzer, String text) {
        var words = new HashMap<String, Integer>();
        try (var tokens = analyzer.tokenStream("faq", text)) {
            var term = tokens.addAttribute(CharTermAttribute.class);
            tokens.reset();
            int length = 0;
            while (tokens.incrementToken()) {
                words.merge(term.toString(), 1, Integer::sum);
                length++;
            }
            tokens.end();
            return new Document(words, length);
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    double[] bm25(String question) {
        var scores = new double[documents.size()];
        if (average == 0) return scores;
        try (var analyzer = new KoreanAnalyzer()) {
            var query = terms(analyzer, question);
            for (var word : query.counts().keySet()) {
                int df = frequency.getOrDefault(word, 0);
                if (df == 0) continue;
                double idf = Math.log1p((documents.size() - df + 0.5) / (df + 0.5));
                for (int i = 0; i < documents.size(); i++) {
                    var document = documents.get(i);
                    int tf = document.counts().getOrDefault(word, 0);
                    scores[i] += idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * document.length() / average));
                }
            }
        }
        return scores;
    }

    List<Integer> rank(String question, double[] dense) {
        if (dense.length != documents.size()) throw new IllegalArgumentException("Unexpected document count");
        return fuse(dense, bm25(question));
    }

    // 두 점수의 단위가 달라 순위만 합쳐요. 동점은 같은 순위로 두고 미일치 문서는 가산하지 않아요.
    static List<Integer> fuse(double[] dense, double[] lexical) {
        if (lexical.length != dense.length) throw new IllegalArgumentException("Inconsistent result count");
        double[] scores = new double[dense.length];
        for (var values : List.of(dense, lexical)) {
            int rank = 0;
            int offset = 0;
            double previous = Double.POSITIVE_INFINITY;
            for (int index : descending(values)) {
                if (values[index] < previous) rank = offset + 1;
                scores[index] += 1.0 / (RRF_K + rank);
                previous = values[index];
                offset++;
            }
        }
        return descending(scores);
    }

    private static List<Integer> descending(double[] scores) {
        return IntStream.range(0, scores.length).filter(i -> scores[i] > 0 && Double.isFinite(scores[i])).boxed()
                .sorted(Comparator.<Integer>comparingDouble(i -> scores[i]).reversed()).toList();
    }
}
