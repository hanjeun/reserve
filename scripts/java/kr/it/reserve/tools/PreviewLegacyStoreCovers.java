package kr.it.reserve.tools;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.StoreCoverVariants;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class PreviewLegacyStoreCovers {
    private static final String LOCAL_SOURCE = "https://cdn\\.reserve\\.it\\.kr/local/users/\\d+/stores/\\d+/thumbnails/[a-f0-9-]{36}\\.(png|jpe?g)";

    public static void main(String[] args) throws Exception {
        if (args.length < 2 || args.length > 21) throw new IllegalArgumentException("Provide an output directory and 1–20 local store cover URLs");
        Path directory = Files.createDirectories(Path.of(args[0]));
        var json = new ObjectMapper();
        Path manifestFile = directory.resolve("manifest.json");
        Map<String, Path> savedOriginals = new LinkedHashMap<>();
        if (Files.isRegularFile(manifestFile)) {
            for (var item : json.readTree(manifestFile.toFile())) {
                String id = item.path("id").asText(), extension = item.path("original").asText();
                if (id.matches("[a-f0-9]{24}") && extension.matches("png|jpg")) {
                    var original = directory.resolve(id + ".original." + extension);
                    if (Files.isRegularFile(original)) savedOriginals.put(item.path("source").asText(), original);
                }
            }
        }
        List<Map<String, String>> manifest = new ArrayList<>();
        try (var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()) {
            for (int index = 1; index < args.length; index++) {
                String source = args[index];
                if (!source.matches(LOCAL_SOURCE)) throw new IllegalArgumentException("Use only RESERVE's local preview cover URLs");
                var uri = URI.create(source);
                Path savedOriginal = savedOriginals.get(source);
                if (savedOriginal != null) {
                    try (var body = Files.newInputStream(savedOriginal)) {
                        byte[] bytes = body.readNBytes(Math.toIntExact(ImageFileValidator.MAX_FILE_BYTES) + 1);
                        String type = savedOriginal.toString().endsWith(".png") ? "image/png" : "image/jpeg";
                        manifest.add(writeCover(directory, source, ImageFileValidator.inspect(bytes, type, uri.getPath())));
                    }
                    continue;
                }
                var response = http.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).GET().build(),
                        HttpResponse.BodyHandlers.ofInputStream());
                try (var body = response.body()) {
                    if (response.statusCode() != 200) throw new IllegalStateException("Local cover responded with " + response.statusCode());
                    byte[] bytes = body.readNBytes(Math.toIntExact(ImageFileValidator.MAX_FILE_BYTES) + 1);
                    var image = ImageFileValidator.inspect(bytes, response.headers().firstValue("content-type").orElse(""), uri.getPath());
                    manifest.add(writeCover(directory, source, image));
                }
            }
        }
        json.writeValue(manifestFile.toFile(), manifest);
    }

    private static Map<String, String> writeCover(Path directory, String source, ImageFileValidator.ValidatedImage image) throws Exception {
        var variants = StoreCoverVariants.from(image);
        var digest = MessageDigest.getInstance("SHA-256");
        digest.update(image.bytes());
        if (variants != null) {
            digest.update(variants.compact());
            digest.update(variants.card());
        }
        String id = HexFormat.of().formatHex(digest.digest()).substring(0, 24);
        Map<String, String> entry = new LinkedHashMap<>();
        entry.put("source", source);
        entry.put("id", id);
        write(directory, entry, "original", image.bytes());
        if (variants != null) {
            write(directory, entry, "compact", variants.compact());
            write(directory, entry, "card", variants.card());
        }
        return entry;
    }

    private static void write(Path directory, Map<String, String> entry, String size, byte[] bytes) throws Exception {
        String extension = StoreCoverVariants.contentType(bytes).equals("image/jpeg") ? "jpg" : "png";
        entry.put(size, extension);
        Files.write(directory.resolve(entry.get("id") + "." + size + "." + extension), bytes);
    }
}
