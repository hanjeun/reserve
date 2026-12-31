package kr.it.reserve.file;

import kr.it.reserve.feed.dto.FeedDto.ProfileRequest;
import kr.it.reserve.feed.entity.FeedProfile.Visibility;
import kr.it.reserve.feed.FeedException;
import kr.it.reserve.feed.service.FeedService;
import org.springframework.http.HttpStatus;
import java.util.concurrent.atomic.AtomicReference;
import kr.it.reserve.review.dto.ReviewCreateRequest;
import kr.it.reserve.review.dto.ReviewUpdateRequest;
import kr.it.reserve.review.service.ReviewService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import kr.it.reserve.business.dto.BusinessVerificationRequest;
import kr.it.reserve.business.service.BusinessVerificationService;
import kr.it.reserve.global.error.BizVerificationException;
import kr.it.reserve.chat.dto.ChatAttachmentPayload;
import kr.it.reserve.chat.entity.ChatRoom;
import kr.it.reserve.chat.repository.ChatRoomRepository;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.file.repository.FileDeletionTaskRepository;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.FileDeletionTaskProcessor;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.UploadTransactions;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.service.MemberService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:staged-files;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "STORE_NEWS_ENABLED=true", "feed.media.local-enabled=false"
})
class StagedUploadIntegrationTest {
    @org.springframework.test.context.DynamicPropertySource
    static void mediaKey(org.springframework.test.context.DynamicPropertyRegistry registry) {
        registry.add("FEED_IMAGE_ENCRYPTION_KEY", () -> java.util.Base64.getEncoder().encodeToString(new byte[32]));
    }

    @Autowired kr.it.reserve.feed.service.FeedMediaService feed;
    @Autowired FeedService profiles;
    @Autowired BusinessVerificationService business;
    @Autowired ReviewService reviews;
    @Autowired StoreRepository stores;
    @Autowired kr.it.reserve.store.service.StoreService storeService;
    @Autowired ReservationRepository reservations;
    @Autowired MemberService account;
    @Autowired MemberRepository members;
    @Autowired ChatRoomRepository rooms;
    @Autowired ChatService chats;
    @Autowired FileStorageService files;
    @Autowired FileDeletionTaskRepository tasks;
    @Autowired FileDeletionOutboxService outbox;
    @Autowired FileDeletionTaskProcessor cleanup;
    @Autowired UploadTransactions uploads;
    private final S3Client sink = mock(S3Client.class);
    private Object original;
    private Member member;

    @BeforeEach void setUp() {
        original = ReflectionTestUtils.getField(files, "s3Client");
        ReflectionTestUtils.setField(files, "s3Client", sink);
        member = members.saveAndFlush(Member.builder().email(UUID.randomUUID() + "@example.invalid")
                .name("합성 회원").role(Role.USER).termsAgreed(true).build());
    }

    @AfterEach void restore() {
        ReflectionTestUtils.setField(files, "s3Client", original);
    }

    @Test void reservesBeforeObjectWriteAndCommitsProfileWithoutKeepingAnActiveDeletion() throws Exception {
        var captured = new java.util.concurrent.atomic.AtomicReference<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            String key = call.getArgument(0, PutObjectRequest.class).key();
            captured.set(key);
            assertThat(tasks.findAll()).anyMatch(task -> key.equals(task.getTarget()) && !task.canAttempt(LocalDateTime.now()));
            return PutObjectResponse.builder().build();
        });
        var result = account.updateProfileImage(member.getId(), image());
        assertThat(result.getProfileImage()).endsWith(captured.get());
        assertThat(tasks.findAll()).noneMatch(task -> captured.get().equals(task.getTarget()));
        verify(sink, never()).deleteObject(any(DeleteObjectRequest.class));
    }

    @Test void changedCredentialsWhileUploadingLeaveOnlyTheUnattachedFileForCleanup() throws Exception {
        var captured = new java.util.concurrent.atomic.AtomicReference<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            captured.set(call.getArgument(0, PutObjectRequest.class).key());
            member.rotateAuthVersion();
            members.saveAndFlush(member);
            return PutObjectResponse.builder().build();
        });
        var file = image();
        assertThatThrownBy(() -> account.updateProfileImage(member.getId(), file))
                .isInstanceOf(kr.it.reserve.global.error.MemberException.class);
        assertThat(members.findById(member.getId()).orElseThrow().getProfileImage()).isNull();
        var ticket = tasks.findAll().stream().filter(t -> captured.get().equals(t.getTarget())).findFirst().orElseThrow();
        cleanup.process(ticket.getId(), LocalDateTime.now().plusHours(2));
        verify(sink).deleteObject(any(DeleteObjectRequest.class));
        assertThatThrownBy(() -> uploads.write(() -> { uploads.attach(captured.get()); return 1; }))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test void rollbackKeepsTheCleanupReservation() {
        String key = "users/" + member.getId() + "/profiles/" + UUID.randomUUID() + ".png";
        outbox.reserveUpload(key);
        assertThatThrownBy(() -> uploads.write(() -> {
            uploads.attach(key);
            tasks.flush();
            throw new IllegalStateException("synthetic rollback");
        })).hasMessage("synthetic rollback");
        assertThat(tasks.findAll()).anyMatch(t -> key.equals(t.getTarget()));
    }

    @Test void settlingDeletedVariantsDoesNotRemoveTheFallbackOriginalOrAnotherDeletion() {
        String stem = "users/" + member.getId() + "/stores/12/thumbnails/" + UUID.randomUUID();
        String key = stem + ".cover-v2.png";
        String fallback = stem + ".png";
        outbox.reserveUpload(key);
        outbox.reserveUpload(fallback);
        outbox.forgetDeletedUpload(key);
        assertThat(tasks.findAll()).noneMatch(t -> key.equals(t.getTarget()))
                .anyMatch(t -> fallback.equals(t.getTarget()) && "UNATTACHED_UPLOAD".equals(t.getSourceType()));
        assertThatThrownBy(() -> uploads.write(() -> { uploads.attach(key); return 1; }))
                .isInstanceOf(IllegalStateException.class);
        uploads.write(() -> { uploads.attach(fallback); return 1; });
    }

    @Test void createsStorePhotosBeforeTheStoreAndReclaimsOnlyTheOldCoverOnEdit() throws Exception {
        member.setRole(Role.BUSINESS);
        members.saveAndFlush(member);
        var keys = new java.util.concurrent.CopyOnWriteArrayList<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            var key = call.getArgument(0, PutObjectRequest.class).key();
            assertThat(tasks.findAll()).anyMatch(t -> key.equals(t.getTarget()) && "UNATTACHED_UPLOAD".equals(t.getSourceType()));
            if (keys.size() < 2) assertThat(stores.countByOwnerIdAndDeletedAtIsNull(member.getId())).isZero();
            keys.add(key);
            return PutObjectResponse.builder().build();
        });

        var input = new kr.it.reserve.store.dto.StoreCreateRequest();
        input.setName("가게 사진 시험");
        input.setCategory("카페");
        input.setAddress("합성 주소");
        input.setMainImage(image());
        input.setDetailImages(java.util.List.of(image()));
        var created = storeService.createStore(input, member);
        assertThat(keys).hasSize(2);
        assertThat(created.getMainImageUrl()).endsWith(keys.getFirst()).contains("/stores/" + created.getPublicId() + "/thumbnails/");
        assertThat(created.getDetailImageUrls()).containsExactly(files.getPublicUrl(keys.getLast()));
        assertThat(tasks.findAll()).noneMatch(t -> keys.contains(t.getTarget()));

        var update = new kr.it.reserve.store.dto.StoreUpdateRequest();
        update.setMainImage(image());
        update.setExistingDetailImageUrls(created.getDetailImageUrls());
        var saved = storeService.updateStore(created.getId(), update, member);
        assertThat(keys).hasSize(3);
        assertThat(saved.getMainImageUrl()).endsWith(keys.getLast()).contains("/stores/" + saved.getId() + "/thumbnails/");
        assertThat(saved.getDetailImageUrls()).containsExactlyElementsOf(created.getDetailImageUrls());
        assertThat(tasks.findAll()).anyMatch(t -> created.getMainImageUrl().equals(t.getTarget())
                && "STORE_MAIN_IMAGE".equals(t.getSourceType())).noneMatch(t -> keys.contains(t.getTarget()));
    }

    @Test void aFailedStorePhotoCannotLeaveAnEmptyStoreOrAnUntrackedUpload() throws Exception {
        member.setRole(Role.BUSINESS);
        members.saveAndFlush(member);
        var keys = new java.util.concurrent.CopyOnWriteArrayList<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            keys.add(call.getArgument(0, PutObjectRequest.class).key());
            if (keys.size() == 2) throw new IllegalStateException("Transfer failed");
            return PutObjectResponse.builder().build();
        });
        var input = new kr.it.reserve.store.dto.StoreCreateRequest();
        input.setName("가게 전송 실패 시험");
        input.setMainImage(image());
        input.setDetailImages(java.util.List.of(image()));
        assertThatThrownBy(() -> storeService.createStore(input, member)).isInstanceOf(kr.it.reserve.global.error.FileException.class);
        assertThat(stores.countByOwnerIdAndDeletedAtIsNull(member.getId())).isZero();
        assertThat(keys).hasSize(2);
        assertThat(tasks.findAll()).filteredOn(t -> keys.contains(t.getTarget())).hasSize(2)
                .allMatch(t -> "UNATTACHED_UPLOAD".equals(t.getSourceType()));
    }

    @Test void reviewUploadRechecksTheVisitAndPreservesAConcurrentEdit() throws Exception {
        var owner = members.saveAndFlush(Member.builder().email(UUID.randomUUID() + "@example.invalid")
                .name("합성 사업자").role(Role.BUSINESS).termsAgreed(true).build());
        Store store = stores.saveAndFlush(Store.builder().owner(owner).name("합성 가게").build());
        Reservation visit = reservations.saveAndFlush(Reservation.builder().member(member).store(store).guestCount(1)
                .reservationDate(java.time.LocalDate.now().minusDays(1)).reservationTime(java.time.LocalTime.NOON)
                .status(Reservation.ReservationStatus.COMPLETED).build());
        var request = new ReviewCreateRequest();
        request.setReservationId(visit.getId());
        request.setTitle("첫 제목");
        request.setContent("합성 사진 검증");
        request.setRating(4);
        var keys = new java.util.ArrayList<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            String key = call.getArgument(0, PutObjectRequest.class).key();
            assertThat(key).contains("/reviews/images/");
            keys.add(key);
            assertThat(reservations.findById(visit.getId()).orElseThrow().isReviewWritten()).isFalse();
            return PutObjectResponse.builder().build();
        });
        var saved = reviews.createReview(request, member, java.util.List.of(image()));
        assertThat(saved.getPhotos()).hasSize(1);
        assertThat(keys).hasSize(2);
        assertThat(tasks.findAll()).noneMatch(t -> keys.contains(t.getTarget()));
        assertThat(reservations.findById(visit.getId()).orElseThrow().isReviewWritten()).isTrue();

        doAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            if (keys.size() == 2) reviews.updateReview(saved.getId(), new ReviewUpdateRequest(3, "새 제목", "다른 편집"), member);
            keys.add(call.getArgument(0, PutObjectRequest.class).key());
            return PutObjectResponse.builder().build();
        }).when(sink).putObject(any(PutObjectRequest.class), any(RequestBody.class));
        var extra = java.util.List.<org.springframework.web.multipart.MultipartFile>of(image());
        var change = new ReviewUpdateRequest(2, "오래된 편집", "늦은 업로드");
        assertThatThrownBy(() -> reviews.updateReview(saved.getId(), change, member, java.util.List.of(), extra))
                .isInstanceOf(kr.it.reserve.global.error.ReviewException.class).hasMessageContaining("변경");
        assertThat(keys).hasSize(4);
        assertThat(tasks.findAll()).anyMatch(t -> keys.getLast().equals(t.getTarget())
                && "UNATTACHED_UPLOAD".equals(t.getSourceType()));
        var current = reviews.getReview(saved.getId(), member);
        assertThat(current.getTitle()).isEqualTo("새 제목");
        assertThat(current.getPhotos()).containsExactlyElementsOf(saved.getPhotos());
    }

    @Test void changingPrivacyDuringProfileUploadKeepsTheNewVisibilityAndReclaimsTheFile() throws Exception {
        var originalProfile = new ProfileRequest("편집 전", "", null, null,
                Visibility.PUBLIC, false, null, null, "new");
        profiles.updateProfile(member.getId(), originalProfile);
        var revision = profiles.myProfile(member.getId()).editVersion();
        var earlier = new ProfileRequest("기존 창", "", null, null,
                Visibility.PUBLIC, false, null, null, revision);
        var newer = new ProfileRequest("새 창", "", null, null,
                Visibility.MEMBERS, false, null, null, revision);
        var captured = new AtomicReference<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            captured.set(call.getArgument(0, PutObjectRequest.class).key());
            profiles.updateProfile(member.getId(), newer);
            return PutObjectResponse.builder().build();
        });

        assertThatThrownBy(() -> profiles.updateProfile(member.getId(), earlier, image()))
                .isInstanceOfSatisfying(FeedException.class,
                        problem -> assertThat(problem.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        var current = profiles.myProfile(member.getId());
        assertThat(current.nickname()).isEqualTo("새 창");
        assertThat(current.visibility()).isEqualTo(Visibility.MEMBERS);
        assertThat(captured.get()).isNotBlank();
        assertThat(tasks.findAll()).anyMatch(t -> captured.get().equals(t.getTarget()) && "UNATTACHED_UPLOAD".equals(t.getSourceType()));
        assertThatThrownBy(() -> profiles.updateProfile(member.getId(), earlier, image()))
                .isInstanceOfSatisfying(FeedException.class,
                        problem -> assertThat(problem.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        verify(sink, times(1)).putObject(any(PutObjectRequest.class), any(RequestBody.class));
    }

    @Test void newsMediaChecksTheOwnerAgainOutsideTheTransfer() throws Exception {
        member.setRole(Role.BUSINESS);
        members.saveAndFlush(member);
        var captured = new java.util.ArrayList<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            String key = call.getArgument(0, PutObjectRequest.class).key();
            assertThat(key).contains("users/" + member.getId() + "/feed/images/");
            captured.add(key);
            if (captured.size() == 2) {
                member.setRole(Role.USER);
                members.saveAndFlush(member);
            }
            return PutObjectResponse.builder().build();
        });
        var uploaded = feed.uploadNews(member.getId(), image());
        assertThat(uploaded.url()).isEqualTo("/api/store-news/media/" + uploaded.id());
        assertThat(captured).hasSize(1);
        var lateImage = image();
        assertThatThrownBy(() -> feed.uploadNews(member.getId(), lateImage))
                .isInstanceOf(kr.it.reserve.feed.FeedException.class);
        assertThat(captured).hasSize(2);
        assertThat(tasks.findAll()).noneMatch(t -> captured.getFirst().equals(t.getTarget()))
                .anyMatch(t -> captured.getLast().equals(t.getTarget()) && "UNATTACHED_UPLOAD".equals(t.getSourceType()));
    }

    @Test void licenseReplacementAttachesOnlyAfterUploadAndReleasesTheFormerKey() throws Exception {
        var keys = new java.util.ArrayList<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            var request = call.getArgument(0, PutObjectRequest.class);
            assertThat(request.cacheControl()).isEqualTo("no-store");
            assertThat(request.key()).contains("users/" + member.getId() + "/businesses/");
            assertThat(tasks.findAll()).anyMatch(task -> request.key().equals(task.getTarget())
                    && "UNATTACHED_UPLOAD".equals(task.getSourceType()));
            keys.add(request.key());
            return PutObjectResponse.builder().build();
        });
        var original = business.submitVerification(member, licenseRequest());
        var changed = business.updateVerification(member, licenseRequest());
        var text = business.updateVerification(member, new BusinessVerificationRequest(null, "새 상호", null, null));
        assertThat(changed.getId()).isEqualTo(original.getId());
        assertThat(keys).containsExactly(original.getLicenseImageKey(), changed.getLicenseImageKey());
        assertThat(text.getLicenseImageKey()).isEqualTo(changed.getLicenseImageKey());
        assertThat(text.getBusinessName()).isEqualTo("새 상호");
        assertThat(tasks.findAll()).noneMatch(t -> changed.getLicenseImageKey().equals(t.getTarget()))
                .anyMatch(t -> original.getLicenseImageKey().equals(t.getTarget()) && "BUSINESS_LICENSE_IMAGE".equals(t.getSourceType()));
    }

    @Test void cancelledApplicationCannotBeRestoredByALateFile() throws Exception {
        var original = business.submitVerification(member, licenseRequest());
        var captured = new java.util.concurrent.atomic.AtomicReference<String>();
        when(sink.putObject(any(PutObjectRequest.class), any(RequestBody.class))).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            captured.set(call.getArgument(0, PutObjectRequest.class).key());
            business.cancelVerification(member);
            return PutObjectResponse.builder().build();
        });
        var input = licenseRequest();
        assertThatThrownBy(() -> business.updateVerification(member, input)).isInstanceOf(BizVerificationException.class);
        assertThat(business.getMyVerificationStatus(member)).isEmpty();
        assertThat(tasks.findAll()).anyMatch(t -> captured.get().equals(t.getTarget())
                && "UNATTACHED_UPLOAD".equals(t.getSourceType()) && !t.canAttempt(LocalDateTime.now()));
        assertThat(captured.get()).isNotEqualTo(original.getLicenseImageKey());
    }

    private static BusinessVerificationRequest licenseRequest() throws Exception {
        return new BusinessVerificationRequest(image(), "합성 가게", "000-00-00000", null);
    }

    @Test void racingUploadsCommitOneMessageAndOneUnreadCount() throws Exception {
        var room = rooms.saveAndFlush(ChatRoom.builder().type(ChatRoom.RoomType.SUPPORT).member(member).build());
        String prefix = "users/" + member.getId() + "/chat/" + room.getId() + "/";
        CyclicBarrier inFlight = new CyclicBarrier(2);
        var count = new AtomicInteger();
        Supplier<ChatAttachmentPayload> upload = () -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            count.incrementAndGet();
            String key = prefix + UUID.randomUUID() + ".bin";
            outbox.reserveUpload(key);
            try { inFlight.await(10, TimeUnit.SECONDS); }
            catch (Exception failure) { throw new IllegalStateException(failure); }
            return new ChatAttachmentPayload(key, "image/png", 2, 2, 150, "example.png");
        };
        var clientId = UUID.randomUUID().toString();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> chats.sendAttachment(member, room.getId(), "", clientId, upload));
            var second = executor.submit(() -> chats.sendAttachment(member, room.getId(), "", clientId, upload));
            assertThat(first.get(20, TimeUnit.SECONDS).getImageUrl()).isNotNull()
                    .isEqualTo(second.get(20, TimeUnit.SECONDS).getImageUrl());
        }
        chats.sendAttachment(member, room.getId(), "", clientId, upload);
        assertThat(count).hasValue(2);
        assertThat(rooms.findById(room.getId()).orElseThrow().getAdminUnread()).isEqualTo(1);
        assertThat(tasks.findAll()).filteredOn(t -> t.getTarget() != null && t.getTarget().startsWith(prefix)).hasSize(1);
    }

    private static MockMultipartFile image() throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(20, 20, BufferedImage.TYPE_INT_RGB), "png", bytes);
        return new MockMultipartFile("image", "sample.png", "image/png", bytes.toByteArray());
    }
}
