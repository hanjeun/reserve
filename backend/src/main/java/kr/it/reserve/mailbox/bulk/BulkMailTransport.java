package kr.it.reserve.mailbox.bulk;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.mailbox.bulk.BulkMailStore.Job;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@FunctionalInterface
interface BulkMailTransport {
    enum Result { ACCEPTED, REJECTED, RETRY, REVIEW }
    record Response(Result result, String id) {}
    Response send(Job job, String messageId);

    static BulkMailTransport simulation() {
        return (job, messageId) -> {
            if (!job.localOnly() || !job.recipient().endsWith(".test")) return new Response(Result.REJECTED, null);
            return new Response(Result.ACCEPTED, job.id());
        };
    }

    static BulkMailTransport resend(String key, ObjectMapper json) {
        if (key.isBlank()) throw new IllegalStateException("Bulk mail requires a dedicated Resend sending key");
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        return (job, messageId) -> {
            if (job.localOnly()) throw new IllegalStateException("Local mail cannot enter delivery");
            try {
                byte[] body = encode(job, messageId, json);
                HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.resend.com/emails"))
                        .timeout(Duration.ofSeconds(20))
                        .header("Authorization", "Bearer " + key)
                        .header("Content-Type", "application/json")
                        .header("Idempotency-Key", "reserve-bulk/" + job.id())
                        .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
                var response = client.send(request, HttpResponse.BodyHandlers.ofString());
                return parse(response.statusCode(), response.body(), json);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return new Response(Result.RETRY, null);
            } catch (IOException e) {
                return new Response(Result.RETRY, null);
            }
        };
    }

    static byte[] encode(Job job, String messageId, ObjectMapper mapper) throws IOException {
        record FilePart(String filename, byte[] content) {}
        record Mail(String from, List<String> to, String subject, String html, String text,
                    Map<String, String> headers, List<FilePart> attachments) {}
        var payload = job.payload();
        var files = payload.attachments().stream().map(f -> new FilePart(f.filename(), f.bytes())).toList();
        return mapper.writeValueAsBytes(new Mail(payload.from(), List.of(job.recipient()), payload.subject(),
                payload.html(), payload.body(), Map.of("Message-ID", messageId), files));
    }

    static Response parse(int status, String body, ObjectMapper json) throws IOException {
        if (status >= 200 && status < 300) {
            var node = json.readTree(body);
            String id = node == null ? "" : node.path("id").asText("");
            if (id.matches("[a-zA-Z0-9_-]{1,128}")) return new Response(Result.ACCEPTED, id);
            return new Response(Result.RETRY, null);
        }
        if (status == 409) {
            var error = json.readTree(body);
            if (error != null && "concurrent_idempotent_requests".equals(error.path("name").asText())) {
                return new Response(Result.RETRY, null);
            }
            return new Response(Result.REVIEW, null);
        }
        if (status == 408 || status == 429 || status >= 500) return new Response(Result.RETRY, null);
        return new Response(Result.REJECTED, null);
    }
}
