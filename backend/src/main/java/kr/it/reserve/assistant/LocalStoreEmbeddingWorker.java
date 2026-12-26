package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.Embedding;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.embedding.EmbeddingRequest;
import org.springframework.ai.embedding.EmbeddingResponse;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

final class LocalStoreEmbeddingWorker implements EmbeddingModel, AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(LocalStoreEmbeddingWorker.class);
    static final int MODEL_DIMENSIONS = 384;
    static final int MAX_BATCH = 11;
    static final String MODEL_VERSION = "614241f622f5-e8f8c211226b-query-v1";
    private final ObjectMapper mapper;
    private final Path directory;
    private final Path script;
    private final ExecutorService io = Executors.newSingleThreadExecutor(Thread.ofVirtual().factory());
    private Worker worker;

    LocalStoreEmbeddingWorker(ObjectMapper mapper, Path directory, Path script) {
        this.mapper = mapper;
        this.directory = directory;
        this.script = script;
    }

    @Override
    public synchronized List<float[]> embed(List<String> texts) {
        return embed(texts, 8);
    }

    // 첫 모델 무결성 검사와 로딩은 서버 시작 때 끝내고 질의 제한은 유지해요.
    synchronized void warmUp() {
        if (worker == null || !worker.process().isAlive()) embed(List.of("가게 문의"), 30);
    }

    private List<float[]> embed(List<String> texts, int coldSeconds) {
        if (texts.isEmpty()) return List.of();
        if (texts.size() > MAX_BATCH || texts.stream().anyMatch(text -> text == null || text.isBlank() || text.length() > 350)) {
            throw new IllegalArgumentException("Invalid local embedding batch");
        }
        boolean cold = worker == null || !worker.process().isAlive();
        try {
            if (cold) worker = start();
            var current = worker;
            var exchange = io.submit(() -> exchange(current, texts));
            var vectors = exchange.get(cold ? coldSeconds : 2, TimeUnit.SECONDS);
            if (cold) LOG.info("Local store embedding worker ready: models=multilingual-e5-small,paraphrase-multilingual-MiniLM");
            return vectors;
        } catch (InterruptedException interrupted) {
            stopWorker();
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Local embedding interrupted");
        } catch (IOException | ExecutionException | TimeoutException failure) {
            stopWorker();
            LOG.warn("Local embedding failed: cold={}, type={}", cold, failure.getClass().getSimpleName());
            throw new IllegalStateException("Local embeddings unavailable");
        }
    }

    private Worker start() throws IOException {
        var windows = directory.resolve("venv/Scripts/python.exe");
        var python = Files.isRegularFile(windows) ? windows : directory.resolve("venv/bin/python");
        var command = new ProcessBuilder(python.toString(), "-I", "-u", script.toString(), "serve",
                directory.resolve("model").toString(), "--expected-version", MODEL_VERSION);
        command.environment().put("TOKENIZERS_PARALLELISM", "false");
        var process = command.redirectError(ProcessBuilder.Redirect.DISCARD).start();
        return new Worker(process, process.outputWriter(StandardCharsets.UTF_8), process.inputReader(StandardCharsets.UTF_8));
    }

    private List<float[]> exchange(Worker active, List<String> texts) throws IOException {
        active.input().write(mapper.writeValueAsString(texts));
        active.input().newLine();
        active.input().flush();
        String response = active.output().readLine();
        if (response == null) throw new IOException("Local embedding worker exited");
        var vectors = mapper.readValue(response, float[][].class);
        if (vectors == null || vectors.length != texts.size()
                || !Arrays.stream(vectors).allMatch(LocalEmbeddingVectors::validPair)) {
            throw new IOException("Invalid embedding response");
        }
        return Arrays.asList(vectors);
    }

    @Override
    public EmbeddingResponse call(EmbeddingRequest request) {
        var vectors = embed(request.getInstructions());
        var results = new ArrayList<Embedding>(vectors.size());
        for (int i = 0; i < vectors.size(); i++) results.add(new Embedding(vectors.get(i), i));
        return new EmbeddingResponse(results);
    }

    @Override public float[] embed(Document document) { return embed(document.getText()); }
    @Override public int dimensions() { return MODEL_DIMENSIONS * 2; }

    private void stopWorker() {
        if (worker != null) worker.process().destroyForcibly();
        worker = null;
    }

    @Override
    public synchronized void close() {
        stopWorker();
        io.shutdownNow();
    }

    private record Worker(Process process, BufferedWriter input, BufferedReader output) { }
}
