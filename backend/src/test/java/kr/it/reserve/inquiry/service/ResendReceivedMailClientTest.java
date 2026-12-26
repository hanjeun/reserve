package kr.it.reserve.inquiry.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.file.dto.MailAttachmentInfo;
import kr.it.reserve.global.error.InquiryException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class ResendReceivedMailClientTest {
    private static final UUID EMAIL = UUID.fromString("11fe80d4-b61a-47af-91a2-e7139a198ba1");
    private static final String BASE = "https://api.resend.com/emails/receiving/" + EMAIL;
    private static final String URL = BASE + "?html_format=cid";
    private static final String RAW_PATH = "/receiving/raw/" + EMAIL + "?Signature=synthetic";
    private static final String MESSAGE_ID = "<raw-mail@example.test>";
    private static final String MIME = "From: sender@example.test\r\nMessage-ID: " + MESSAGE_ID
            + "\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n원문\r\n";
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final ResendReceivedMailClient client = new ResendReceivedMailClient(new ObjectMapper(), builder, "synthetic-api");

    @Test
    void readsTheRequestedEmailFromTheReceivingApi() {
        server.expect(requestTo(URL)).andExpect(method(HttpMethod.GET))
                .andExpect(header("Authorization", "Bearer synthetic-api"))
                .andRespond(withSuccess("{\"id\":\"" + EMAIL + "\",\"text\":\"합성 본문\"}", MediaType.APPLICATION_JSON));
        assertThat(client.retrieve(EMAIL).orElseThrow().path("text").asText()).isEqualTo("합성 본문");
        server.verify();
    }

    @Test
    void providerFailureAndMismatchedIdCanBeRetried() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        server.expect(requestTo(URL)).andRespond(withSuccess("{\"id\":\"different\"}", MediaType.APPLICATION_JSON));
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> client.retrieve(EMAIL)).isInstanceOfSatisfying(InquiryException.class,
                    error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        }
        server.verify();
    }

    @Test
    void expiredOriginalIsNotRetriedButWebhookFailureAndProviderLimitsStayRetriable() {
        server.expect(requestTo(BASE)).andRespond(withStatus(HttpStatus.NOT_FOUND));
        server.expect(requestTo(BASE)).andRespond(withSuccess("x".repeat(2 * 1024 * 1024 + 1), MediaType.APPLICATION_JSON));
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.GONE));
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.NOT_FOUND));
        server.expect(requestTo(BASE)).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> client.retrieveOriginal(EMAIL)).isInstanceOfSatisfying(InquiryException.class,
                    error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        }
        assertThatThrownBy(() -> client.retrieve(EMAIL)).isInstanceOfSatisfying(InquiryException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> client.retrieveOriginal(EMAIL)).isInstanceOfSatisfying(InquiryException.class,
                error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        server.verify();
    }

    @Test
    void expiredOriginalAttachmentIsMissingWhetherMetadataOrContentIsGone() throws Exception {
        var mapper = new ObjectMapper();
        var attachments = mapper.createArrayNode();
        String id = UUID.randomUUID().toString();
        String lookup = BASE + "/attachments/" + id;
        String download = "https://cdn.resend.app/" + EMAIL + "/attachments/" + id + "?signature=synthetic";
        var item = attachments.addObject().put("id", id).put("content_type", "image/png")
                .put("size", 47).put("filename", "old.png").put("download_url", download);
        var info = ResendReceivedMailClient.unstoredAttachments(attachments, List.of()).getFirst();
        server.expect(requestTo(lookup)).andRespond(withStatus(HttpStatus.GONE));
        server.expect(requestTo(lookup)).andRespond(withSuccess(mapper.writeValueAsString(item), MediaType.APPLICATION_JSON));
        server.expect(requestTo(download)).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withStatus(HttpStatus.NOT_FOUND));
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> client.retrieveAttachment(EMAIL, info)).isInstanceOfSatisfying(InquiryException.class,
                    error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        }
        server.verify();
    }

    @Test
    void overlongResponseUsesTheEnvelopeWithoutParsingTheFullBody() {
        server.expect(requestTo(URL)).andRespond(withSuccess("x".repeat(2 * 1024 * 1024 + 1), MediaType.APPLICATION_JSON));
        assertThat(client.retrieve(EMAIL)).isEmpty();
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"cdn.resend.app", "inbound-cdn.resend.com"})
    void downloadsOnlyTheRequestedMimeTextWithoutApiCredentials(String host) {
        String url = "https://" + host + RAW_PATH;
        var raw = new ObjectMapper().createObjectNode().put("download_url", url)
                .put("size", MIME.getBytes(StandardCharsets.UTF_8).length);
        server.expect(requestTo(url)).andExpect(method(HttpMethod.GET)).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess(MIME.getBytes(StandardCharsets.UTF_8), MediaType.parseMediaType("message/rfc822")));
        assertThat(client.retrieveRaw(EMAIL, raw, MESSAGE_ID)).contains(MIME);
        server.verify();
    }

    @Test
    void neverDownloadsRawOutsideTheAllowedCdnOrForAnotherMessage() {
        var raw = new ObjectMapper().createObjectNode();
        String host = "https://cdn.resend.app";
        for (String url : List.of("http://cdn.resend.app" + RAW_PATH, "https://cdn.resend.app.example.test" + RAW_PATH,
                "https://example.resend.com" + RAW_PATH, "https://user@cdn.resend.app" + RAW_PATH,
                host + ":80" + RAW_PATH, host + RAW_PATH + "#fragment", host + "/receiving/raw/" + EMAIL,
                host + "/other" + RAW_PATH, host + RAW_PATH.replace(EMAIL.toString(), UUID.randomUUID().toString()))) {
            assertThat(client.retrieveRaw(EMAIL, raw.put("download_url", url), MESSAGE_ID)).isEmpty();
        }
        raw.put("download_url", host + RAW_PATH).put("size", 2 * 1024 * 1024 + 1);
        assertThat(client.retrieveRaw(EMAIL, raw, MESSAGE_ID)).isEmpty();
        server.verify();
    }

    @Test
    void rawRejectsRedirectsPartialBodiesWrongMimeAndInvalidOrOversizedBytes() {
        String url = "https://inbound-cdn.resend.com" + RAW_PATH;
        var raw = new ObjectMapper().createObjectNode().put("download_url", url);
        server.expect(requestTo(url)).andRespond(withStatus(HttpStatus.FOUND).header("Location", "https://example.test"));
        server.expect(requestTo(url)).andRespond(withStatus(HttpStatus.PARTIAL_CONTENT).body(MIME));
        server.expect(requestTo(url)).andRespond(withSuccess(MIME.replace(MESSAGE_ID, "<different@example.test>"), MediaType.TEXT_PLAIN));
        server.expect(requestTo(url)).andRespond(withSuccess("<html>서버 안내</html>", MediaType.TEXT_HTML));
        byte[] invalid = MIME.getBytes(StandardCharsets.UTF_8);
        invalid[invalid.length - 1] = (byte) 0xff;
        server.expect(requestTo(url)).andRespond(withSuccess(invalid, MediaType.APPLICATION_OCTET_STREAM));
        server.expect(requestTo(url)).andRespond(withSuccess(MIME + "a".repeat(2 * 1024 * 1024), MediaType.TEXT_PLAIN));
        for (int i = 0; i < 6; i++) assertThat(client.retrieveRaw(EMAIL, raw, MESSAGE_ID)).isEmpty();
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"cdn.resend.app", "inbound-cdn.resend.com"})
    void downloadsOnlyTheMailPhotoFromTheProviderCdnWithoutSendingTheApiKey(String host) throws Exception {
        var mapper = new ObjectMapper();
        String photo = UUID.randomUUID().toString();
        String other = UUID.randomUUID().toString();
        String download = "https://" + host + "/" + EMAIL + "/attachments/" + photo + "?signature=synthetic";
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), "png", bytes);
        var received = mapper.createArrayNode();
        var attachment = received.addObject().put("id", photo).put("size", bytes.size())
                .put("filename", "photo.png").put("content_type", "image/png").put("content_id", "<inline@example.test>");
        var outside = attachment.deepCopy().put("id", other);
        received.add(outside);
        var listing = mapper.createObjectNode();
        listing.putArray("data").add(outside.deepCopy().put("download_url", "https://example.invalid/photo.png"))
                .add(attachment.deepCopy().put("download_url", download));
        server.expect(requestTo(BASE + "/attachments")).andExpect(header("Authorization", "Bearer synthetic-api"))
                .andRespond(withSuccess(mapper.writeValueAsString(listing), MediaType.APPLICATION_JSON));
        server.expect(requestTo(download)).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess(bytes.toByteArray(), MediaType.IMAGE_PNG));
        assertThat(client.retrieveAttachments(EMAIL, received)).singleElement().satisfies(photoData -> {
            assertThat(photoData.contentType()).isEqualTo("image/png");
            assertThat(photoData.contentId()).isEqualTo("inline@example.test");
            assertThat(photoData.bytes()).isEqualTo(bytes.toByteArray());
        });
        server.verify();
    }

    @Test
    void missingWebhookSizesAreResolvedOnlyForMatchingFilesWithinTheMailBudget() throws Exception {
        var mapper = new ObjectMapper();
        var event = mapper.createArrayNode();
        var listing = mapper.createObjectNode();
        var data = listing.putArray("data");
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), "png", bytes);
        for (String name : List.of("unlisted", "unrelated", "oversize", "photo")) {
            String id = UUID.randomUUID().toString();
            var file = mapper.createObjectNode().put("id", id).put("filename", name + ".png")
                    .put("content_type", "image/png").put("content_id", name);
            if (!name.equals("unrelated")) event.add(file);
            if (!name.equals("unlisted")) data.add(file.deepCopy().put("size", name.equals("oversize") ? 6 * 1024 * 1024 + 1 : bytes.size())
                    .put("download_url", "https://cdn.resend.app/" + EMAIL + "/attachments/" + id));
        }
        server.expect(requestTo(BASE + "/attachments"))
                .andRespond(withSuccess(mapper.writeValueAsString(listing), MediaType.APPLICATION_JSON));
        server.expect(requestTo(data.get(2).path("download_url").asText())).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess(bytes.toByteArray(), MediaType.IMAGE_PNG));
        assertThat(client.retrieveAttachments(EMAIL, event)).singleElement().satisfies(photo -> {
            assertThat(photo.contentId()).isEqualTo("photo");
            assertThat(photo.bytes()).isEqualTo(bytes.toByteArray());
        });
        server.verify();
    }

    @Test
    void clearsOnlyInlineIdsSharedByMultipleValidatedDownloads() throws Exception {
        var mapper = new ObjectMapper();
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), "png", bytes);
        var received = mapper.createArrayNode();
        var listing = mapper.createObjectNode();
        var data = listing.putArray("data");
        for (String cid : List.of("<duplicate>", "duplicate", "kept", "kept")) {
            String id = UUID.randomUUID().toString();
            var file = received.addObject().put("id", id).put("size", bytes.size())
                    .put("filename", id + ".png").put("content_type", "image/png").put("content_id", cid);
            data.add(file.deepCopy().put("download_url", "https://cdn.resend.app/" + EMAIL + "/attachments/" + id));
        }
        server.expect(requestTo(BASE + "/attachments"))
                .andRespond(withSuccess(mapper.writeValueAsString(listing), MediaType.APPLICATION_JSON));
        for (int index = 0; index < data.size(); index++) {
            byte[] body = index == 2 ? new byte[bytes.size()] : bytes.toByteArray();
            server.expect(requestTo(data.get(index).path("download_url").asText())).andExpect(headerDoesNotExist("Authorization"))
                    .andRespond(withSuccess(body, MediaType.IMAGE_PNG));
        }
        var files = client.retrieveAttachments(EMAIL, received);
        assertThat(files).hasSize(3);
        assertThat(files.get(0).contentId()).isNull();
        assertThat(files.get(1).contentId()).isNull();
        assertThat(files.get(2).contentId()).isEqualTo("kept");
        server.verify();
    }

    @Test
    void rejectsLookalikesOtherMessageIdsAndUnexpectedUrlComponentsWithoutDownloading() throws Exception {
        var mapper = new ObjectMapper();
        var received = mapper.createArrayNode();
        var listing = mapper.createObjectNode();
        var data = listing.putArray("data");
        for (String url : List.of("https://cdn.resend.app.example.test", "https://user@cdn.resend.app",
                "https://cdn.resend.app:81", "http://cdn.resend.app", "https://cdn.resend.app/other",
                "https://cdn.resend.app#fragment")) {
            UUID id = UUID.randomUUID();
            var file = received.addObject().put("id", id.toString()).put("size", 10)
                    .put("filename", "document.pdf").put("content_type", "application/pdf");
            data.add(file.deepCopy().put("download_url", url + "/" + EMAIL + "/attachments/" + id));
        }
        server.expect(requestTo(BASE + "/attachments"))
                .andRespond(withSuccess(mapper.writeValueAsString(listing), MediaType.APPLICATION_JSON));
        assertThat(client.retrieveAttachments(EMAIL, received)).isEmpty();
        server.verify();
    }

    @Test
    void originalExcludesLegacyPhotosAndLoadsOnlyRequestedDocumentWithFreshUrl() throws Exception {
        var mapper = new ObjectMapper();
        var original = mapper.createObjectNode().put("id", EMAIL.toString());
        var attachments = original.putArray("attachments");
        var image = attachments.addObject().put("id", UUID.randomUUID().toString()).put("content_type", "image/png")
                .put("size", 47).put("filename", "before.png").put("content_id", "<logo@example.test>");
        attachments.add(image.deepCopy());
        UUID id = UUID.randomUUID();
        var bytes = "%PDF-1.7\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        var document = attachments.addObject().put("id", id.toString()).put("content_type", "application/pdf")
                .put("size", bytes.length).put("filename", "../견적서.pdf");
        String download = "https://cdn.resend.app/" + EMAIL + "/attachments/" + id + "?signature=synthetic";
        server.expect(requestTo(BASE)).andRespond(withSuccess(mapper.writeValueAsString(original), MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/attachments/" + id)).andExpect(header("Authorization", "Bearer synthetic-api"))
                .andRespond(withSuccess(mapper.writeValueAsString(document.deepCopy().put("download_url", download)),
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo(download)).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess(bytes, MediaType.APPLICATION_PDF));

        var metadata = ResendReceivedMailClient.resolveAttachments(client.retrieveOriginal(EMAIL).orElseThrow().path("attachments"),
                List.of(new MailAttachmentInfo(1L, "photo-1.png", "image/png", 47, null)));
        assertThat(metadata.storedContentIds()).containsOnlyKeys(1L).containsEntry(1L, "logo@example.test");
        assertThat(metadata.unstored()).singleElement().satisfies(info -> {
            assertThat(info.filename()).isEqualTo("견적서.pdf");
            assertThat(info.original()).isTrue();
            assertThat(client.retrieveAttachment(EMAIL, info).orElseThrow().bytes()).isEqualTo(bytes);
        });
        server.verify();
    }

    @Test
    void theLegacySequenceNumberDoesNotChooseBetweenSameSizePhotosOnEitherSide() {
        var items = new ObjectMapper().createArrayNode();
        var first = items.addObject().put("id", UUID.randomUUID().toString()).put("content_type", "image/png")
                .put("size", 47).put("filename", "photo-1.png").put("content_id", "<first@example.test>");
        var stored = new MailAttachmentInfo(1L, "photo-1.png", "image/png", 47, null);
        var another = new MailAttachmentInfo(2L, "photo-2.png", "image/png", 47, null);
        var twoStored = ResendReceivedMailClient.resolveAttachments(items, List.of(stored, another));
        assertThat(twoStored.storedContentIds()).isEmpty();
        assertThat(twoStored.unstored()).hasSize(1);
        items.add(first.deepCopy().put("id", UUID.randomUUID().toString()).put("filename", "other.png")
                .put("content_id", "second@example.test"));
        var twoOriginals = ResendReceivedMailClient.resolveAttachments(items, List.of(stored));
        assertThat(twoOriginals.storedContentIds()).isEmpty();
        assertThat(twoOriginals.unstored()).hasSize(2);

        var known = new MailAttachmentInfo(3L, "other.png", "image/png", 47, "second@example.test");
        var distinct = ResendReceivedMailClient.resolveAttachments(items, List.of(stored, known));
        assertThat(distinct.storedContentIds()).containsOnlyKeys(1L).containsEntry(1L, "first@example.test");
        assertThat(distinct.unstored()).isEmpty();
    }

    @Test
    void aRepeatedInlineIdIsNotAppliedToEitherImage() {
        var items = new ObjectMapper().createArrayNode();
        var first = items.addObject().put("id", UUID.randomUUID().toString()).put("content_type", "image/png")
                .put("size", 47).put("filename", "logo.png").put("content_id", "<logo@example.test>");
        items.add(first.deepCopy().put("id", UUID.randomUUID().toString()).put("size", 48));
        var stored = new MailAttachmentInfo(1L, "photo-1.png", "image/png", 47, null);
        var result = ResendReceivedMailClient.resolveAttachments(items, List.of(stored));
        assertThat(result.storedContentIds()).isEmpty();
        assertThat(result.unstored()).singleElement().satisfies(file -> {
            assertThat(file.size()).isEqualTo(48);
            assertThat(file.contentId()).isNull();
        });
    }

    @Test
    void skipsInvalidTypeAndSizeButKeepsTheValidDocumentInOriginalOrder() throws Exception {
        var mapper = new ObjectMapper();
        var received = mapper.createArrayNode();
        var listing = mapper.createObjectNode();
        var data = listing.putArray("data");
        for (String name : List.of("wrong.pdf", "long.txt", "mismatch.txt", "valid.csv")) {
            String id = UUID.randomUUID().toString();
            var file = received.addObject().put("id", id).put("filename", name)
                    .put("content_type", "application/octet-stream").put("size", 4);
            String download = "https://cdn.resend.app/" + EMAIL + "/attachments/" + id;
            var item = file.deepCopy().put("download_url", download);
            if (name.startsWith("mismatch")) item.put("content_type", "image/png");
            data.add(item);
        }
        server.expect(requestTo(BASE + "/attachments"))
                .andRespond(withSuccess(mapper.writeValueAsString(listing), MediaType.APPLICATION_JSON));
        for (var item : data) {
            String name = item.path("filename").asText();
            if (name.startsWith("mismatch")) continue;
            server.expect(requestTo(item.path("download_url").asText())).andRespond(
                    withSuccess(name.startsWith("long") ? "12345" : "a,b\n", MediaType.APPLICATION_OCTET_STREAM));
        }
        assertThat(client.retrieveAttachments(EMAIL, received)).singleElement().satisfies(file -> {
            assertThat(file.filename()).isEqualTo("valid.csv");
            assertThat(file.contentType()).isEqualTo("text/csv");
        });
        server.verify();
    }
}
