package kr.it.reserve.assistant;

import org.springframework.ai.embedding.EmbeddingModel;

import java.util.ArrayList;
import java.util.List;

final class LocalEmbeddingVectors {
    private static final int SPLIT = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
    private static final int BATCH = LocalStoreEmbeddingWorker.MAX_BATCH;

    private LocalEmbeddingVectors() {}

    static List<float[]> embed(EmbeddingModel model, List<String> texts) {
        if (model.dimensions() != SPLIT * 2) throw new IllegalStateException("Invalid local embedding dimensions");
        var result = new ArrayList<float[]>(texts.size());
        for (int i = 0; i < texts.size(); i += BATCH) {
            var batch = texts.subList(i, Math.min(texts.size(), i + BATCH));
            var vectors = model.embed(batch);
            if (vectors.size() != batch.size() || !vectors.stream().allMatch(LocalEmbeddingVectors::validPair)) {
                throw new IllegalStateException("Invalid local embedding pair");
            }
            result.addAll(vectors);
        }
        return result;
    }

    static boolean validPair(float[] vector) {
        // 한쪽 모델의 영벡터도 후보 간 점수차와 충돌 판정을 무효화해요.
        return vector != null && vector.length == SPLIT * 2 && hasSignal(vector, 0, SPLIT)
                && hasSignal(vector, SPLIT, vector.length);
    }

    static boolean hasSignal(float[] vector, int start, int end) {
        boolean nonzero = false;
        for (int i = start; i < end; i++) {
            if (!Float.isFinite(vector[i])) return false;
            nonzero |= vector[i] != 0;
        }
        return nonzero;
    }

    static double cosine(float[] left, float[] right, int start, int end) {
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
