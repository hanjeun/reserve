package kr.it.reserve.file;

import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.util.FileStoragePaths;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.core.sync.RequestBody;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Map;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class FileStorageTransactionCompensationTest {

    private FileStorageService fileStorageService;
    private S3Client s3Client;

    @BeforeEach
    void setUp() {
        fileStorageService = new FileStorageService();
        s3Client = mock(S3Client.class);
        ReflectionTestUtils.setField(fileStorageService, "bucket", "test-bucket");
        ReflectionTestUtils.setField(fileStorageService, "cloudfrontDomain", "cdn.example.test");
        ReflectionTestUtils.setField(fileStorageService, "envPrefix", "test");
        ReflectionTestUtils.setField(fileStorageService, "s3Client", s3Client);
        when(s3Client.putObject(
                any(software.amazon.awssdk.services.s3.model.PutObjectRequest.class),
                any(software.amazon.awssdk.core.sync.RequestBody.class)))
                .thenReturn(PutObjectResponse.builder().build());
        TransactionSynchronizationManager.initSynchronization();
    }

    @AfterEach
    void tearDown() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void reviewThumbnailAndOriginalAreBothRemovedOnRollback() {
        String key = fileStorageService.storeEncryptedReviewImage(new byte[36], new byte[33], "users/1/reviews/images");
        String thumbnail = FileStoragePaths.reviewThumbnailKey(key);
        assertThat(thumbnail).isNotNull();
        verify(s3Client).putObject(argThat((PutObjectRequest request) -> thumbnail.equals(request.key())), any(RequestBody.class));
        verify(s3Client).putObject(argThat((PutObjectRequest request) -> key.equals(request.key())), any(RequestBody.class));
        for (TransactionSynchronization transaction : TransactionSynchronizationManager.getSynchronizations()) {
            transaction.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        }
        verify(s3Client).deleteObject(argThat((DeleteObjectRequest request) -> thumbnail.equals(request.key())));
        verify(s3Client).deleteObject(argThat((DeleteObjectRequest request) -> key.equals(request.key())));
    }

    @Test
    void writesAndCompensatesStoreCoverSizesWithOneVersionedOriginal() throws Exception {
        ReflectionTestUtils.setField(fileStorageService, "storeCoverVariantsEnabled", true);
        var fixture = largeCover();
        String key = fileStorageService.storeFile(fixture, FileStoragePaths.storeThumbnail(1L, 12L));
        assertThat(key).startsWith("test/users/1/stores/12/thumbnails/").endsWith(".cover-v2.png");
        var requests = org.mockito.ArgumentCaptor.forClass(PutObjectRequest.class);
        var bodies = org.mockito.ArgumentCaptor.forClass(RequestBody.class);
        verify(s3Client, times(3)).putObject(requests.capture(), bodies.capture());
        assertThat(requests.getAllValues()).extracting(PutObjectRequest::key)
                .containsExactly(key + ".512", key + ".768", key);
        assertThat(requests.getAllValues()).extracting(PutObjectRequest::contentType)
                .containsExactly("image/jpeg", "image/jpeg", "image/png");
        long resizedBytes = requests.getAllValues().get(0).contentLength() + requests.getAllValues().get(1).contentLength();
        assertThat(resizedBytes).isLessThan(fixture.getSize());
        var byteBodies = bodies.getAllValues();
        for (int i = 0; i < 2; i++) {
            try (var stream = byteBodies.get(i).contentStreamProvider().newStream()) {
                var decoded = ImageIO.read(stream);
                assertThat(decoded.getWidth()).isEqualTo(i == 0 ? 384 : 768);
                assertThat(decoded.getHeight()).isEqualTo(i == 0 ? 192 : 384);
            }
        }
        complete(TransactionSynchronization.STATUS_ROLLED_BACK);
        var deleted = org.mockito.ArgumentCaptor.forClass(DeleteObjectRequest.class);
        verify(s3Client, times(3)).deleteObject(deleted.capture());
        assertThat(deleted.getAllValues()).extracting(DeleteObjectRequest::key).containsExactly(key + ".512", key + ".768", key);
    }

    @Test
    void removesTheOriginalAndBothLegacyCompanions() {
        String key = "test/users/1/stores/12/thumbnails/00000000-0000-4000-8000-000000000012.cover-v1.png";
        fileStorageService.deleteFileRequired(key);
        var deleted = org.mockito.ArgumentCaptor.forClass(DeleteObjectRequest.class);
        verify(s3Client, times(3)).deleteObject(deleted.capture());
        assertThat(deleted.getAllValues()).extracting(DeleteObjectRequest::key).containsExactly(key + ".256", key + ".768", key);
    }

    @Test
    void partialStoreCoverUploadCompensatesAndKeepsTheOriginalUploadAvailable() throws Exception {
        ReflectionTestUtils.setField(fileStorageService, "storeCoverVariantsEnabled", true);
        when(s3Client.putObject(any(PutObjectRequest.class), any(RequestBody.class)))
                .thenReturn(PutObjectResponse.builder().build()).thenThrow(new IllegalStateException("synthetic second put failure"))
                .thenReturn(PutObjectResponse.builder().build());
        var fixture = largeCover();
        String original = fileStorageService.storeFile(fixture, FileStoragePaths.storeThumbnail(1L, 12L));
        var uploaded = org.mockito.ArgumentCaptor.forClass(PutObjectRequest.class);
        verify(s3Client, times(3)).putObject(uploaded.capture(), any(RequestBody.class));
        assertThat(original).doesNotContain(".cover-v");
        String key = original.replace(".png", ".cover-v2.png");
        assertThat(uploaded.getAllValues()).extracting(PutObjectRequest::key).containsExactly(key + ".512", key + ".768", original);
        var deleted = org.mockito.ArgumentCaptor.forClass(DeleteObjectRequest.class);
        verify(s3Client, times(3)).deleteObject(deleted.capture());
        assertThat(deleted.getAllValues()).extracting(DeleteObjectRequest::key).containsExactly(key + ".512", key + ".768", key);
        complete(TransactionSynchronization.STATUS_COMMITTED);
        verify(s3Client, never()).deleteObject(argThat((DeleteObjectRequest request) -> original.equals(request.key())));
    }

    @Test
    void failureOfTheVersionedOriginalCompensatesBothVariants() throws Exception {
        ReflectionTestUtils.setField(fileStorageService, "storeCoverVariantsEnabled", true);
        when(s3Client.putObject(any(PutObjectRequest.class), any(RequestBody.class)))
                .thenReturn(PutObjectResponse.builder().build(), PutObjectResponse.builder().build())
                .thenThrow(new IllegalStateException("synthetic original put failure"));
        var fixture = largeCover();
        assertThatThrownBy(() -> fileStorageService.storeFile(fixture, FileStoragePaths.storeThumbnail(1L, 12L)))
                .isInstanceOf(kr.it.reserve.global.error.FileException.class);
        var uploaded = org.mockito.ArgumentCaptor.forClass(PutObjectRequest.class);
        verify(s3Client, times(3)).putObject(uploaded.capture(), any(RequestBody.class));
        String key = uploaded.getAllValues().getLast().key();
        var deleted = org.mockito.ArgumentCaptor.forClass(DeleteObjectRequest.class);
        verify(s3Client, times(3)).deleteObject(deleted.capture());
        assertThat(deleted.getAllValues()).extracting(DeleteObjectRequest::key).containsExactly(key + ".512", key + ".768", key);
        assertThat(TransactionSynchronizationManager.getSynchronizations()).isEmpty();
    }

    @Test
    void keepsOneObjectWhenDisabledOrOutsidePublicStoreCovers() throws Exception {
        var photo = largeCover();
        String disabled = fileStorageService.storeFile(photo, FileStoragePaths.storeThumbnail(1L, 12L));
        ReflectionTestUtils.setField(fileStorageService, "storeCoverVariantsEnabled", true);
        String privateImage = fileStorageService.storeFile(photo, FileStoragePaths.business(1L));
        assertThat(disabled).doesNotContain(".cover-v");
        assertThat(privateImage).doesNotContain(".cover-v");
        verify(s3Client, times(2)).putObject(any(PutObjectRequest.class), any(RequestBody.class));
    }

    @Test
    void keepsSmallStoreCoversAtTheirExistingSingleObjectCost() {
        ReflectionTestUtils.setField(fileStorageService, "storeCoverVariantsEnabled", true);
        String key = fileStorageService.storeFile(image(), FileStoragePaths.storeThumbnail(1L, 12L));
        assertThat(key).doesNotContain(".cover-v");
        verify(s3Client, times(1)).putObject(any(PutObjectRequest.class), any(RequestBody.class));
    }

    private MockMultipartFile largeCover() throws Exception {
        var bitmap = new BufferedImage(1024, 512, BufferedImage.TYPE_INT_RGB);
        var random = new Random(317);
        for (int y = 0; y < bitmap.getHeight(); y++) {
            for (int x = 0; x < bitmap.getWidth(); x++) bitmap.setRGB(x, y, random.nextInt(0x1000000));
        }
        try (var output = new ByteArrayOutputStream()) {
            ImageIO.write(bitmap, "png", output);
            return new MockMultipartFile("mainImage", "cover.png", "image/png", output.toByteArray());
        } finally { bitmap.flush(); }
    }

    @Test
    @DisplayName("DB 트랜잭션이 롤백되면 방금 업로드한 S3 객체를 보상 삭제한다")
    void deletesNewObjectAfterRollback() {
        String key = fileStorageService.storeFile(image(), "users/1/profiles");

        complete(TransactionSynchronization.STATUS_ROLLED_BACK);

        assertThat(key).startsWith("test/users/1/profiles/").endsWith(".png");
        verify(s3Client).deleteObject(any(DeleteObjectRequest.class));
    }

    @Test
    @DisplayName("DB 트랜잭션이 커밋되면 새 S3 객체를 유지한다")
    void keepsNewObjectAfterCommit() {
        fileStorageService.storeFile(image(), "users/1/profiles");

        complete(TransactionSynchronization.STATUS_COMMITTED);

        verify(s3Client, never()).deleteObject(any(DeleteObjectRequest.class));
    }

    @Test
    void encryptedPhotoAlsoGetsCompensatedWhenMessageTransactionRollsBack() {
        fileStorageService.storeEncryptedChatImage(new byte[32], "users/1/chat/10");
        complete(TransactionSynchronization.STATUS_ROLLED_BACK);
        verify(s3Client).deleteObject(any(DeleteObjectRequest.class));
    }

    @Test
    void feedAvatarUsesSharedImageValidationAndCompensatesOnlyNewKeyOnDatabaseRollback() {
        String key = fileStorageService.storeFile(image(), kr.it.reserve.file.util.FileStoragePaths.feedProfile(7L));

        complete(TransactionSynchronization.STATUS_ROLLED_BACK);

        assertThat(key).startsWith("test/users/7/feed/profiles/").endsWith(".png");
        verify(s3Client).deleteObject(org.mockito.ArgumentMatchers.<DeleteObjectRequest>argThat(request -> key.equals(request.key())));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "local"})
    void avatarAndBusinessUploadsPreventCachingWithoutChangingOtherImagePolicies(String environmentPrefix) {
        ReflectionTestUtils.setField(fileStorageService, "envPrefix", environmentPrefix);
        String publicCache = "public, max-age=86400, must-revalidate";
        Map<String, String> policies = Map.of(
                FileStoragePaths.userProfile(7L), "no-store",
                FileStoragePaths.feedProfile(7L), "no-store",
                FileStoragePaths.business(7L), "no-store",
                FileStoragePaths.storeImage(7L, 3L), publicCache,
                FileStoragePaths.storeThumbnail(7L, 3L), publicCache,
                FileStoragePaths.advertisement(7L, 3L), publicCache,
                FileStoragePaths.notice(3L), publicCache,
                FileStoragePaths.supportAvatar(), publicCache);
        policies.forEach((prefix, policy) -> {
            String key = fileStorageService.storeFile(image(), prefix);
            assertThat(key).startsWith((environmentPrefix.isEmpty() ? "" : environmentPrefix + "/") + prefix + "/");
            verify(s3Client).putObject(argThat((PutObjectRequest request) -> key.equals(request.key())
                    && "test-bucket".equals(request.bucket()) && policy.equals(request.cacheControl())), any(RequestBody.class));
        });
    }

    private MockMultipartFile image() {
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", output);
            return new MockMultipartFile(
                    "image", "profile.png", "image/png", output.toByteArray());
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }

    private void complete(int status) {
        TransactionSynchronizationManager.getSynchronizations()
                .forEach(synchronization -> synchronization.afterCompletion(status));
    }
}
