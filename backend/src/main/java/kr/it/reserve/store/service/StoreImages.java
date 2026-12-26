package kr.it.reserve.store.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.store.dto.StoreCreateRequest;
import kr.it.reserve.store.dto.StoreUpdateRequest;
import kr.it.reserve.store.entity.Store;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import kr.it.reserve.store.util.StorePublicAddress;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executor;

/** 사진 전송은 잠금 밖에서 끝내고 순서와 교체·회수는 가게 저장과 함께 커밋해요. */
@Slf4j(topic = "kr.it.reserve.store.service.StoreService")
final class StoreImages {
    private final FileStorageService fileStorageService;
    private final FileDeletionOutboxService fileDeletionOutboxService;
    private final ObjectMapper objectMapper;
    private final Executor imageUploadExecutor;

    StoreImages(FileStorageService storage, FileDeletionOutboxService deletion, ObjectMapper mapper, Executor executor) {
        fileStorageService = storage;
        fileDeletionOutboxService = deletion;
        objectMapper = mapper;
        imageUploadExecutor = executor;
    }

    record Staged(Uploaded main, List<Uploaded> details) {
        static final Staged EMPTY = new Staged(null, List.of());
    }

    private record Uploaded(String key, String url, ImageDimension dim) {}

    static boolean hasFiles(MultipartFile main, List<MultipartFile> details) {
        return main != null && !main.isEmpty()
                || details != null && details.stream().anyMatch(file -> file != null && !file.isEmpty());
    }

    Staged forCreation(Long memberId, UUID publicId, StoreCreateRequest request) {
        return stage(request.getMainImage(), request.getDetailImages(),
                FileStoragePaths.newStoreImage(memberId, publicId, true), FileStoragePaths.newStoreImage(memberId, publicId, false));
    }

    Staged forEdit(Long memberId, Long storeId, StoreUpdateRequest request) {
        return stage(request.getMainImage(), request.getDetailImages(),
                FileStoragePaths.storeThumbnail(memberId, storeId), FileStoragePaths.storeImage(memberId, storeId));
    }

    private Uploaded upload(MultipartFile image, String prefix) {
        String key = fileStorageService.stageStoreImage(image, prefix);
        return new Uploaded(key, fileStorageService.getPublicUrl(key), readImageDimension(image));
    }

    private Staged stage(MultipartFile main, List<MultipartFile> details, String mainPrefix, String detailPrefix) {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Store uploads require a detached transaction");
        }
        var cover = main == null || main.isEmpty() ? null : upload(main, mainPrefix);
        if (details == null || details.isEmpty()) return new Staged(cover, List.of());
        var futures = new ArrayList<CompletableFuture<Uploaded>>();
        try {
            for (var image : details) {
                if (image == null || image.isEmpty()) continue;
                futures.add(CompletableFuture.supplyAsync(() -> upload(image, detailPrefix), imageUploadExecutor));
            }
            CompletableFuture.allOf(futures.toArray(CompletableFuture[]::new)).join();
            return new Staged(cover, futures.stream().map(CompletableFuture::join).toList());
        } catch (RuntimeException error) {
            // 실행기 포화 시 이미 시작한 작업도 요청 파일이 닫히기 전에 끝내요. 미연결 키는 아웃박스가 회수해요.
            CompletableFuture.allOf(futures.toArray(CompletableFuture[]::new)).handle((ok, failure) -> null).join();
            if (error instanceof CompletionException && error.getCause() instanceof RuntimeException cause) throw cause;
            throw error;
        }
    }

    private void attach(Staged staged) {
        if (staged.main() != null) fileDeletionOutboxService.attachUpload(staged.main().key());
        staged.details().forEach(item -> fileDeletionOutboxService.attachUpload(item.key()));
    }

    void create(Store savedStore, Staged staged) {
        attach(staged);
        if (staged.main() != null) setCover(savedStore, staged.main());
        if (!staged.details().isEmpty()) {
            savedStore.setDetailImageList(staged.details().stream().map(Uploaded::url).toList());
            savedStore.setDetailImagesMeta(toDetailImagesMetaJson(staged.details().stream().map(Uploaded::dim).toList()));
        }
    }

    private void setCover(Store store, Uploaded cover) {
        store.setMainImageUrl(cover.url());
        store.setMainImageWidth(cover.dim().width());
        store.setMainImageHeight(cover.dim().height());
    }

    private record ImageDimension(Integer width, Integer height) {}

    private List<ImageDimension> parseDetailImagesMeta(String json) {
        if (json == null || json.trim().isEmpty()) return new ArrayList<>();
        try {
            return objectMapper.readValue(json, new TypeReference<List<ImageDimension>>() {});
        } catch (Exception e) {
            log.warn("Failed to parse detailImagesMeta, treating as empty: errorType={}",
                    e.getClass().getSimpleName());
            return new ArrayList<>();
        }
    }

    private String toDetailImagesMetaJson(List<ImageDimension> list) {
        try {
            return objectMapper.writeValueAsString(list);
        } catch (Exception e) {
            log.warn("Failed to serialize detailImagesMeta: errorType={}", e.getClass().getSimpleName());
            return null;
        }
    }

    private ImageDimension readImageDimension(MultipartFile file) {
        int[] dim = fileStorageService.readImageDimensions(file);
        return dim != null ? new ImageDimension(dim[0], dim[1]) : new ImageDimension(null, null);
    }

    void validate(Store store, StoreUpdateRequest request) {
        validateExistingStoreImageReferences(store, request);
        resolveDetailImageOrder(request);
    }

    void updateStoreImages(Store store, StoreUpdateRequest request, Staged staged) {
        validateExistingStoreImageReferences(store, request);
        List<DetailImageSlot> detailOrder = resolveDetailImageOrder(request);
        attach(staged);
        if (staged.main() != null) {
            String old = store.getMainImageUrl();
            setCover(store, staged.main());
            deletePhoto(store, old, true);
        } else if (request.getExistingMainImageUrl() != null) {
            store.setMainImageUrl(request.getExistingMainImageUrl());
        }

        // 상세 이미지: 이전 URL → 이전 크기 매핑을 미리 구성해둔다(순서가 바뀌어도 URL 기준으로 찾음)
        List<String> oldUrls = store.getDetailImageList();
        List<ImageDimension> oldDims = parseDetailImagesMeta(store.getDetailImagesMeta());
        Map<String, ImageDimension> urlToDim = new HashMap<>();
        for (int i = 0; i < oldUrls.size() && i < oldDims.size(); i++) {
            urlToDim.put(oldUrls.get(i), oldDims.get(i));
        }

        List<String> keptUrls = request.getExistingDetailImageUrls() != null
                ? request.getExistingDetailImageUrls() : List.of();
        List<Uploaded> uploaded = staged.details();

        List<String> finalDetailImages = new ArrayList<>();
        List<ImageDimension> finalDetailDims = new ArrayList<>();
        appendDetailImagesInOrder(detailOrder, keptUrls, uploaded, urlToDim, finalDetailImages, finalDetailDims);

        // 삭제된 파일 처리
        List<String> currentDetailImages = store.getDetailImageList();
        if (currentDetailImages != null) {
            for (String existingUrl : currentDetailImages) {
                if (!finalDetailImages.contains(existingUrl)) {
                    deletePhoto(store, existingUrl, false);
                }
            }
        }
        store.setDetailImageList(finalDetailImages);
        store.setDetailImagesMeta(toDetailImagesMetaJson(finalDetailDims));
    }

    void deletePhoto(Store store, String target, boolean cover) {
        if (target == null || target.isBlank() || store.getOwner() == null || store.getOwner().getId() == null) return;
        Long ownerId = store.getOwner().getId();
        String numerical = cover ? FileStoragePaths.storeThumbnail(ownerId, store.getId())
                : FileStoragePaths.storeImage(ownerId, store.getId());
        String expected = numerical;
        if (StorePublicAddress.path(store.getPublicId()) != null && target.contains("/stores/" + store.getPublicId() + "/")) {
            expected = FileStoragePaths.newStoreImage(ownerId, UUID.fromString(store.getPublicId()), cover);
        }
        enqueueManagedFileDeletion(target, expected, cover ? "STORE_MAIN_IMAGE" : "STORE_DETAIL_IMAGE", store.getId());
    }

    private void appendDetailImagesInOrder(
            List<DetailImageSlot> detailOrder,
            List<String> keptUrls,
            List<Uploaded> uploaded,
            Map<String, ImageDimension> urlToDim,
            List<String> finalDetailImages,
            List<ImageDimension> finalDetailDims) {
        if (detailOrder.isEmpty()) {
            // 순서 정보가 없는 예전 클라이언트: 기존 이미지 → 새 이미지
            for (String url : keptUrls) {
                finalDetailImages.add(url);
                finalDetailDims.add(urlToDim.getOrDefault(url, new ImageDimension(null, null)));
            }
            for (Uploaded r : uploaded) {
                finalDetailImages.add(r.url());
                finalDetailDims.add(r.dim());
            }
        } else {
            for (DetailImageSlot slot : detailOrder) {
                if (slot.existing()) {
                    String url = keptUrls.get(slot.index());
                    finalDetailImages.add(url);
                    finalDetailDims.add(urlToDim.getOrDefault(url, new ImageDimension(null, null)));
                } else {
                    Uploaded r = uploaded.get(slot.index());
                    finalDetailImages.add(r.url());
                    finalDetailDims.add(r.dim());
                }
            }
        }
    }

    /** 기존 URL은 이 가게의 같은 역할에 저장된 값만 유지한다. 삭제할 때는 관리 경로의 소유권을 별도로 확인해 다른 자원의 파일을 지우지 않는다. */
    private void validateExistingStoreImageReferences(Store store, StoreUpdateRequest request) {
        String requestedMain = request.getExistingMainImageUrl();
        if (requestedMain != null
                && (requestedMain.isBlank() || !requestedMain.equals(store.getMainImageUrl()))) {
            throw staleStoreImageReference();
        }

        List<String> requestedDetails = request.getExistingDetailImageUrls();
        if (requestedDetails == null) return;

        Set<String> currentDetails = new HashSet<>(store.getDetailImageList());
        Set<String> uniqueRequestedDetails = new HashSet<>();
        for (String requestedDetail : requestedDetails) {
            if (requestedDetail == null
                    || requestedDetail.isBlank()
                    || !currentDetails.contains(requestedDetail)
                    || !uniqueRequestedDetails.add(requestedDetail)) {
                throw staleStoreImageReference();
            }
        }
    }

    /** 상세 이미지 한 칸 — 기존 이미지(existingDetailImageUrls)의 i번째인지, 새 파일(detailImages)의 j번째인지. */
    private record DetailImageSlot(boolean existing, int index) {}

    /**
     * {@code detailImageOrder} 를 칸 목록으로 푼다. 빈 목록이면 기존 → 새 순서를 그대로 쓴다.
     *
     * <p>기존 개수 + 새 개수와 길이가 같고, 모든 항목이 범위 안이며 중복이 없어야 한다 = 정확히 한 번씩 쓰는 순열.
     * 하나라도 어긋나면 사진이 빠지거나 두 번 들어가므로 저장하지 않고 거절한다.
     */
    private List<DetailImageSlot> resolveDetailImageOrder(StoreUpdateRequest request) {
        List<String> order = request.getDetailImageOrder();
        if (order == null || order.isEmpty()) return List.of();

        int existingCount = request.getExistingDetailImageUrls() != null ? request.getExistingDetailImageUrls().size() : 0;
        int newCount = request.getDetailImages() == null ? 0
                : (int) request.getDetailImages().stream().filter(f -> f != null && !f.isEmpty()).count();
        if (order.size() != existingCount + newCount) throw invalidDetailImageOrder();

        Set<String> seen = new HashSet<>();
        List<DetailImageSlot> slots = new ArrayList<>();
        for (String token : order) {
            if (token == null || !token.matches("[en]\\d{1,2}") || !seen.add(token)) throw invalidDetailImageOrder();
            boolean existing = token.charAt(0) == 'e';
            int index = Integer.parseInt(token.substring(1));
            if (index >= (existing ? existingCount : newCount)) throw invalidDetailImageOrder();
            slots.add(new DetailImageSlot(existing, index));
        }
        return slots;
    }

    private StoreException invalidDetailImageOrder() {
        return new StoreException(
                "상세 이미지 순서 정보가 올바르지 않아요. 새로고침한 뒤 다시 시도해주세요.",
                HttpStatus.BAD_REQUEST);
    }

    private StoreException staleStoreImageReference() {
        return new StoreException(
                "가게 이미지가 다른 곳에서 변경됐어요. 새로고침한 뒤 다시 시도해주세요.",
                HttpStatus.CONFLICT);
    }

    /** 검증되지 않은 DB URL이 있어도 다른 리소스의 S3 객체를 삭제하지 않는다. */
    void enqueueManagedFileDeletion(
            String target,
            String expectedPrefix,
            String sourceType,
            Long sourceId) {
        if (target == null || target.isBlank()) return;
        if (expectedPrefix == null
                || !fileStorageService.isManagedFileUnderPrefix(target, expectedPrefix)) {
            log.warn("Skipped file deletion outside resource boundary: sourceType={}, sourceId={}",
                    sourceType, sourceId);
            return;
        }
        fileDeletionOutboxService.enqueue(target, sourceType, sourceId);
    }

}
