package kr.it.reserve.business;

import kr.it.reserve.business.controller.BusinessVerificationApiController;
import kr.it.reserve.business.entity.BusinessVerification;
import kr.it.reserve.business.repository.BusinessVerificationRepository;
import kr.it.reserve.business.service.BusinessVerificationService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.global.error.FileException;
import kr.it.reserve.member.entity.Member;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import software.amazon.awssdk.services.s3.S3Client;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class BusinessLicensePhotoTest {
    @Mock BusinessVerificationRepository repository;
    @Mock FileStorageService storage;
    @InjectMocks BusinessVerificationService service;

    @ParameterizedTest
    @CsvSource({"360,180,320,160", "200,400,160,320", "450,450,320,320", "22,30,22,30"})
    void keepsAspectAndServesUnmodifiedOriginalWithoutCaching(int width, int height, int smallWidth, int smallHeight) throws Exception {
        var buffer = new ByteArrayOutputStream();
        var source = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        ImageIO.write(source, "png", buffer);
        var original = buffer.toByteArray();
        var key = "local/users/7/businesses/test.png";
        var application = BusinessVerification.builder().id(52L).member(Member.builder().id(7L).build())
                .licenseImageKey(key).build();
        when(repository.findById(52L)).thenReturn(Optional.of(application));
        when(storage.readBusinessLicense(key, 7L)).thenReturn(original);
        var controller = new BusinessVerificationApiController(service);
        var preview = controller.getLicense(52L, true);
        assertThat(preview.getHeaders().getCacheControl()).contains("no-store");
        assertThat(preview.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_PNG);
        var small = ImageIO.read(new ByteArrayInputStream(preview.getBody()));
        assertThat(small.getWidth()).isEqualTo(smallWidth);
        assertThat(small.getHeight()).isEqualTo(smallHeight);
        var full = controller.getLicense(52L, false);
        assertThat(full.getBody()).containsExactly(original);
        assertThat(full.getHeaders().getCacheControl()).contains("no-store");
        assertThat(full.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
    }

    @Test void rejectsForeignPathsBeforeReadingStorage() {
        var files = new FileStorageService();
        var s3 = mock(S3Client.class);
        ReflectionTestUtils.setField(files, "s3Client", s3);
        ReflectionTestUtils.setField(files, "envPrefix", "local");
        for (String key : List.of("local/users/8/businesses/example.png", "local/users/7/profiles/example.png",
                "users/7/businesses/example.png", "local/users/7/businesses/../example.png")) {
            assertThatThrownBy(() -> files.readBusinessLicense(key, 7L)).isInstanceOf(FileException.class);
        }
        verifyNoInteractions(s3);
    }
}
