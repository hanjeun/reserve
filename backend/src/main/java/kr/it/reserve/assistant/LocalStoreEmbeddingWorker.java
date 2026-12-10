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
        if (texts.isEmpty()) return List.of();
        boolean cold = worker == null || !worker.process().isAlive();
        try {
            if (cold) worker = start();
            var current = worker;
            var exchange = io.submit(() -> exchange(current, texts));
            var vectors = exchange.get(cold ? 8 : 2, TimeUnit.SECONDS);
            if (cold) LOG.info("Local store embedding worker ready: models=multilingual-e5-small,paraphrase-multilingual-MiniLM");
            return vectors;
        } catch (InterruptedException interrupted) {
            stopWorker();
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Local embedding interrupted");
        } catch (IOException | ExecutionException | TimeoutException failure) {
            stopWorker();
            throw new IllegalStateException("Local embeddings unavailable");
        }
    }

    private Worker start() throws IOException {
        var windows = directory.resolve("venv/Scripts/python.exe");
        var python = Files.isRegularFile(windows) ? windows : directory.resolve("venv/bin/python");
        var command = new ProcessBuilder(python.toString(), "-I", "-u", script.toString(), "serve", directory.resolve("model").toString());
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
        return Arrays.asList(mapper.readValue(response, float[][].class));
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
