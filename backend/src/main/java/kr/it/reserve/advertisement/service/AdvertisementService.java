package kr.it.reserve.advertisement.service;

import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.advertisement.dto.AdCreateRequest;
import kr.it.reserve.advertisement.dto.AdPaymentPrepareResponse;
import kr.it.reserve.advertisement.dto.AdUpdateRequest;
import kr.it.reserve.advertisement.dto.AdvertisementResponse;
import kr.it.reserve.advertisement.entity.AdStatus;
import kr.it.reserve.advertisement.entity.AdType;
import kr.it.reserve.advertisement.entity.Advertisement;
import kr.it.reserve.advertisement.entity.BannerCopyPreset;
import kr.it.reserve.advertisement.entity.BannerMotionPreset;
import kr.it.reserve.advertisement.repository.AdvertisementRepository;
import kr.it.reserve.audit.service.AuditLogService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.UploadTransactions;
import org.springframework.transaction.annotation.Propagation;
import kr.it.reserve.global.error.AdvertisementException;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.payment.service.PortoneService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import kr.it.reserve.global.common.PageRequests;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.Duration;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.LongAdder;
import java.util.function.BiConsumer;

/**
 * 가게 광고 서비스.
 *
 * 광고 콘텐츠·노출을 관리한다. 금융 상태는 AdPaymentService/AdPaymentLedgerService의 관문을 거친다.
 * 예약 결제 원장과 광고 시도 원장은 분리하고 PortOne 통신·웹훅 inbox만 공유한다.
 * 단계별 실패 복구와 수동 확인 경계는 docs/technical/ad-payments.md를 따른다.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AdvertisementService {

    // 현재 적용 중인 일 단위 가격 정책. 변경 시 결제 금액·사용자 안내를 함께 검토한다.
    private static final int BADGE_PRICE_PER_DAY  = 1_000;
    private static final int BANNER_PRICE_PER_DAY = 5_000;
    // 한 줄 제목·내용 + 정사각 썸네일인 가로형 위젯이므로 신규 배너는 대표 이미지 한 장만 받는다.
    private static final int MAX_BANNER_IMAGES = 1;

    record BannerCopyContent(String title, String description) {}

    private final AdvertisementRepository advertisementRepository;
    private final ReservationRepository reservationRepository;
    private final StoreRepository storeRepository;
    private final FileStorageService fileStorageService;
    private final UploadTransactions uploads;
    private final FileDeletionOutboxService fileDeletionOutboxService;
    private final PortoneService portoneService;
    private final AdPaymentService adPaymentService;
    private final AdPaymentLedgerService adPaymentLedgerService;
    private final AdCounterBuffer adCounterBuffer;
    private final AuditLogService auditLogService;

    /**
     * 광고 신청 + 결제 준비 (사업자용, 본인 가게만)
     */
    @Transactional(propagation = Propagation.NEVER)
    public AdPaymentPrepareResponse createAd(AdCreateRequest request, Member owner) {
        if (!AdType.BANNER.name().equals(request.getAdType())) {
            return uploads.write(() -> saveAd(request, owner, null, List.of()));
        }
        BannerOwner before = uploads.write(() -> bannerOwner(prepareAd(request, owner).store()));
        List<String> keys = uploadBanners(request.getImages(), owner.getId(), before.storeId());
        return uploads.write(() -> saveAd(request, owner, before, keys));
    }

    private record BannerOwner(Long storeId, Long ownerId, int version) {}
    private record PreparedAd(Store store, AdType type, int amount, BannerCopyContent copy, BannerMotionPreset motion) {}

    private BannerOwner bannerOwner(Store store) {
        var owner = store.getOwner();
        if (owner.isDeleted() || owner.isSuspended() || owner.isAccountProtected()) {
            throw AdvertisementException.forbidden("본인 가게의 광고만 변경할 수 있어요.");
        }
        return new BannerOwner(store.getId(), owner.getId(), owner.getAuthVersion());
    }

    private PreparedAd prepareAd(AdCreateRequest request, Member owner) {
        // 영업 종료와 같은 가게 행 잠금을 쓴다. 준비도 확인 직후 새 광고가 끼어드는
        // check-then-close 레이스를 막고, 이미 종료된 가게에는 신청을 만들지 않는다.
        Store store = storeRepository.findByIdForUpdate(request.getStoreId())
                .orElseThrow(StoreException::notFound);

        if (store.isDeleted()) {
            throw StoreException.notFound();
        }
        if (store.isSuspended()) {
            throw StoreException.forbidden("운영이 중단된 가게에는 광고를 등록할 수 없어요.");
        }

        if (store.getOwner() == null || !store.getOwner().getId().equals(owner.getId())) {
            throw StoreException.forbidden("본인 가게에만 광고를 등록할 수 있어요.");
        }
        if (store.isPersonalRegistration()) {
            throw StoreException.forbidden("개인 공간에는 광고를 등록할 수 없어요.");
        }

        AdType adType;
        try {
            adType = AdType.valueOf(request.getAdType());
        } catch (Exception e) {
            throw new AdvertisementException("광고 유형이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }

        // 중복 신청 방지: 카카오페이 결제창이 닫히지 않은 채로 남아있거나 사용자가 결제를
        // 마무리지으면 모달을 닫고 "새 광고 신청"을 다시 누를 수 있어, 같은 가게+타입으로 결제 대기/실패
        // 상태인 신청이 이미 쌓이는 버그가 있었다 — 같은 건이 있으면 새로 만들지 않고 기존 신청을 재사용하게 막는다.
        advertisementRepository
                .findFirstByStoreIdAndAdTypeAndStatusInAndStartDateGreaterThanEqual(
                        store.getId(), adType,
                        List.of(AdStatus.PENDING_PAYMENT, AdStatus.PAYMENT_FAILED),
                        ServiceTime.today())
                .ifPresent(existing -> {
                    throw new AdvertisementException(
                            "이미 결제 대기 중인 " + (adType == AdType.BADGE ? "노출형" : "배너형") +
                            " 신청이 있어요. 기존 신청을 결제하거나 취소한 후 다시 시도해주세요.",
                            HttpStatus.CONFLICT);
                });

        validateAdDates(request.getStartDate(), request.getEndDate());

        long days = ChronoUnit.DAYS.between(request.getStartDate(), request.getEndDate()) + 1;
        int amount = calculateAmount(adType, days);
        BannerCopyContent bannerCopy = adType == AdType.BANNER
                ? resolveBannerContent(request.getBannerCopyKey(), request.getTitle(), request.getDescription())
                : null;
        BannerMotionPreset bannerMotion = adType == AdType.BANNER
                ? resolveBannerMotion(request.getBannerMotionKey())
                : null;

        return new PreparedAd(store, adType, amount, bannerCopy, bannerMotion);
    }

    private AdPaymentPrepareResponse saveAd(AdCreateRequest request, Member owner, BannerOwner before, List<String> keys) {
        var plan = prepareAd(request, owner);
        Store store = plan.store();
        var adType = plan.type();
        var bannerCopy = plan.copy();
        var bannerMotion = plan.motion();
        int amount = plan.amount();
        if (adType == AdType.BANNER && (keys.isEmpty() || !bannerOwner(store).equals(before))) {
            throw AdvertisementException.forbidden("가게의 소유자가 변경됐어요.");
        }
        List<String> imageUrls = attachBanners(keys);

        String merchantUid = "AD" + UUID.randomUUID().toString().replace("-", "");

        Advertisement ad = Advertisement.builder()
                .store(store)
                .adType(adType)
                .title(bannerCopy != null ? bannerCopy.title() : null)
                .description(bannerCopy != null ? bannerCopy.description() : null)
                .bannerMotion(bannerMotion)
                .startDate(request.getStartDate())
                .endDate(request.getEndDate())
                .amount(amount)
                .merchantUid(merchantUid)
                .status(AdStatus.PENDING_PAYMENT)
                .build();
        ad.setImageUrlList(imageUrls);

        advertisementRepository.save(ad);
        var checkoutTerms = adPaymentLedgerService.registerNew(ad);
        log.info("Advertisement created (pending payment): adId={}, storeId={}, type={}, amount={}",
                ad.getId(), store.getId(), adType, amount);

        return AdPaymentPrepareResponse.builder()
                .adId(ad.getId())
                .merchantUid(merchantUid)
                .amount(amount)
                .productName(store.getName() + " " + (adType == AdType.BADGE ? "노출형 광고" : "배너 광고"))
                .buyerName(resolveBuyerName(store.getOwner(), owner.getEmail()))
                .buyerEmail(owner.getEmail())
                .buyerTel("")
                .storeId(portoneService.getStoreId())
                .checkoutTerms(checkoutTerms)
                .build();
    }

    private void validateAdDates(LocalDate startDate, LocalDate endDate) {
        if (startDate == null || endDate == null) {
            throw new AdvertisementException("노출 시작일과 종료일을 입력해주세요.", HttpStatus.BAD_REQUEST);
        }
        if (startDate.isBefore(ServiceTime.today())) {
            throw new AdvertisementException("시작일은 오늘 이후여야 해요.", HttpStatus.BAD_REQUEST);
        }
        if (endDate.isBefore(startDate)) {
            throw new AdvertisementException("종료일은 시작일 이후여야 해요.", HttpStatus.BAD_REQUEST);
        }

    }

    private List<String> uploadBanners(List<MultipartFile> images, Long ownerId, Long storeId) {
        if (images == null || images.isEmpty() || images.stream().allMatch(MultipartFile::isEmpty)) {
            throw new AdvertisementException("배너 광고는 이미지가 최소 1장 필요해요.", HttpStatus.BAD_REQUEST);
        }
        if (images.size() > MAX_BANNER_IMAGES) {
            throw new AdvertisementException("배너 이미지는 최대 " + MAX_BANNER_IMAGES + "장까지 등록할 수 있어요.", HttpStatus.BAD_REQUEST);
        }
        return images.stream().filter(image -> !image.isEmpty())
                .map(image -> fileStorageService.stageBanner(image, ownerId, storeId)).toList();
    }

    private List<String> attachBanners(List<String> keys) {
        keys.forEach(uploads::attach);
        return keys.stream().map(fileStorageService::getPublicUrl).toList();
    }

    static int calculateAmount(AdType adType, long days) {
        int pricePerDay = adType == AdType.BADGE ? BADGE_PRICE_PER_DAY : BANNER_PRICE_PER_DAY;
        // int로 잘라 음수·다른 금액을 만들지 않는다. 파일 업로드나 PG 호출 전에 거부한다.
        if (days <= 0 || days > Integer.MAX_VALUE / pricePerDay) {
            throw new AdvertisementException("광고 기간이 결제 가능한 범위를 벗어났어요.", HttpStatus.BAD_REQUEST);
        }
        return Math.toIntExact(pricePerDay * days);
    }

    private static BannerCopyPreset resolveBannerCopy(String key) {
        if (key == null || key.isBlank()) return BannerCopyPreset.AVAILABLE_NOW;
        try {
            return BannerCopyPreset.valueOf(key.trim());
        } catch (IllegalArgumentException exception) {
            throw new AdvertisementException("배너 문구 선택이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }
    }

    /**
     * 추천 문구와 사용자 수정 문구가 모두 이 관문을 지난다. 제목·내용을 둘 다 보내면 사용자 문구를,
     * 둘 다 비우면 추천 문구를 사용한다. DB 컬럼 한도보다 긴 값은 파일 업로드 전에 거부한다.
     */
    static BannerCopyContent resolveBannerContent(String key, String title, String description) {
        BannerCopyPreset preset = resolveBannerCopy(key);
        boolean hasTitle = title != null && !title.isBlank();
        boolean hasDescription = description != null && !description.isBlank();

        if (!hasTitle && !hasDescription) {
            return new BannerCopyContent(preset.title(), preset.description());
        }
        if (!hasTitle || !hasDescription) {
            throw new AdvertisementException("배너 제목과 내용을 모두 입력해주세요.", HttpStatus.BAD_REQUEST);
        }

        String normalizedTitle = normalizeBannerText(title);
        String normalizedDescription = normalizeBannerText(description);
        if (normalizedTitle.length() > Advertisement.BANNER_TITLE_MAX_LENGTH) {
            throw new AdvertisementException(
                    "배너 제목은 " + Advertisement.BANNER_TITLE_MAX_LENGTH + "자 이내로 입력해주세요.",
                    HttpStatus.BAD_REQUEST);
        }
        if (normalizedDescription.length() > Advertisement.BANNER_DESCRIPTION_MAX_LENGTH) {
            throw new AdvertisementException(
                    "배너 내용은 " + Advertisement.BANNER_DESCRIPTION_MAX_LENGTH + "자 이내로 입력해주세요.",
                    HttpStatus.BAD_REQUEST);
        }
        return new BannerCopyContent(normalizedTitle, normalizedDescription);
    }

    private static String normalizeBannerText(String value) {
        return value.strip().replaceAll("\\s+", " ");
    }

    static BannerMotionPreset resolveBannerMotion(String key) {
        if (key == null || key.isBlank()) return BannerMotionPreset.SOFT_RISE;
        try {
            return BannerMotionPreset.valueOf(key.trim());
        } catch (IllegalArgumentException exception) {
            throw new AdvertisementException("배너 모션 선택이 올바르지 않아요.", HttpStatus.BAD_REQUEST);
        }
    }

    /**
     * 결제 대상 가게 소유자의 이름을 결제창 표시값으로 사용한다.
     * 이름이 비어 있으면 이메일 앞부분, 그마저 없으면 기본 표시명을 사용해 null을 보내지 않는다.
     * 표시명은 소유권 검증을 대신하지 않으며 호출부에서 대상 가게의 소유권을 먼저 확인한다.
     */
    private String resolveBuyerName(Member storeOwner, String fallbackEmail) {
        if (storeOwner != null && storeOwner.getName() != null && !storeOwner.getName().isBlank()) {
            return storeOwner.getName();
        }
        log.warn("Advertisement payment: store owner name is missing, falling back to email local-part");
        if (fallbackEmail != null && fallbackEmail.contains("@")) {
            return fallbackEmail.substring(0, fallbackEmail.indexOf('@'));
        }
        return "고객";
    }

    /** PG 상태를 재확인한 뒤 동일 READY를 재사용하거나 확정 실패 시도만 교체한다. */
    public AdPaymentPrepareResponse preparePayment(Long adId, Member owner) {
        return adPaymentService.prepare(adId, owner.getId());
    }

    public void acceptCheckoutTerms(Long adId, Member owner, AdPaymentPrepareResponse.CheckoutAcceptance acceptance) {
        adPaymentLedgerService.acceptCheckoutTerms(adId, owner.getId(), acceptance);
    }

    public AdvertisementResponse verifyPayment(String merchantUid, Member owner) {
        return adPaymentService.verify(merchantUid, owner.getId());
    }

    /** 모바일 콜백은 인증 증거가 아니다. PG 재조회와 원장 상태 전이는 동일한 관문을 거친다. */
    public AdvertisementResponse verifyPaymentByMerchantUid(String merchantUid) {
        return adPaymentService.verify(merchantUid, null);
    }

    /** 공개 노출 — 타입별 ACTIVE + 기간 내 광고를 생성일 역순으로 조회하고 삭제·정지 가게를 제외한다. */
    @Transactional(readOnly = true)
    public List<AdvertisementResponse> getActiveAds(AdType adType) {
        LocalDate today = ServiceTime.today();
        return advertisementRepository
                .findByStatusAndAdTypeAndStartDateLessThanEqualAndEndDateGreaterThanEqualOrderByCreatedAtDesc(
                        AdStatus.ACTIVE, adType, today, today)
                .stream()
                .filter(ad -> !ad.isDeleted() && !ad.getStore().isDeleted() && !ad.getStore().isSuspended())
                .map(AdvertisementResponse::fromEntity)
                .toList();
    }

    /** 내 광고 신청 내역 (사업자용) — 사용자 입력 페이지 크기는 공통 관문에서 최대 100으로 제한한다. */
    @Transactional(readOnly = true)
    public Page<AdvertisementResponse> getMyAds(
            Member owner, int page, int size, Long storeId, String keyword) {
        long normalizedStoreId = storeId == null ? 0L : storeId;
        String normalizedKeyword = escapeLikeKeyword(keyword == null ? "" : keyword.trim());
        return advertisementRepository.findMyAds(
                        owner, normalizedStoreId, normalizedKeyword, PageRequests.bounded(page, size))
                .map(AdvertisementResponse::fromEntity);
    }

    private static String escapeLikeKeyword(String keyword) {
        return keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    /** 전체 광고 목록 (관리자용) */
    @Transactional(readOnly = true)
    public Page<AdvertisementResponse> getAllAds(int page, int size) {
        return getAllAds(page, size, null);
    }

    public Page<AdvertisementResponse> getAllAds(int page, int size, String keyword) {
        Pageable pageable = PageRequests.bounded(page, size);
        String normalized = (keyword == null) ? "" : keyword.trim();
        return advertisementRepository.searchForAdmin(normalized, pageable)
                .map(AdvertisementResponse::fromEntity);
    }

    /** 광고 강제 중단 (관리자용) — 사전 승인 대신 사후 제재 */
    @Transactional
    public void suspendAd(Long adId, String reason) {
        Advertisement ad = adPaymentLedgerService.lockAdvertisement(adId);
        ad.setStatus(AdStatus.SUSPENDED);
        ad.setSuspendReason(reason != null ? reason : "운영 정책 위반");
        log.info("Advertisement suspended: adId={}", adId);
    }

    /** 취소 의도를 먼저 커밋한다. 환불 완료는 별도 PG 대사가 확인한다. */
    public void cancelAd(Long adId, Member owner) {
        adPaymentService.cancel(adId, owner.getId());
    }

    public AdPaymentLedgerService.CancellationQuote cancellationQuote(Long adId, Member owner) {
        return adPaymentLedgerService.ownerCancellationQuote(adId, owner.getId());
    }

    /** 본인 배너의 콘텐츠만 수정하며, 결제 조건과 종료된 광고는 변경하지 않는다. */
    @Transactional(propagation = Propagation.NEVER)
    public AdvertisementResponse updateAd(Long adId, AdUpdateRequest request, Member owner) {
        var images = request.getImages();
        if (images == null || images.stream().allMatch(MultipartFile::isEmpty)) {
            return uploads.write(() -> editAd(editableBanner(adId, owner), request, List.of()));
        }
        var before = uploads.write(() -> bannerSnapshot(editableBanner(adId, owner)));
        var keys = uploadBanners(images, owner.getId(), before.owner().storeId());
        return uploads.write(() -> {
            var ad = editableBanner(adId, owner);
            if (!before.equals(bannerSnapshot(ad))) {
                throw new AdvertisementException("광고가 변경됐어요. 다시 확인해주세요.", HttpStatus.CONFLICT);
            }
            return editAd(ad, request, keys);
        });
    }

    private record BannerSnapshot(BannerOwner owner, List<String> images, String title, String description,
                                  BannerMotionPreset motion, AdStatus status) {}

    private BannerSnapshot bannerSnapshot(Advertisement ad) {
        return new BannerSnapshot(bannerOwner(ad.getStore()), List.copyOf(ad.getImageUrlList()), ad.getTitle(),
                ad.getDescription(), ad.getBannerMotion(), ad.getStatus());
    }

    private Advertisement editableBanner(Long adId, Member owner) {
        Advertisement ad = adPaymentLedgerService.lockAdvertisement(adId);

        if (ad.getStore().getOwner() == null || !ad.getStore().getOwner().getId().equals(owner.getId())) {
            throw AdvertisementException.forbidden("본인 광고만 수정할 수 있어요.");
        }
        if (ad.getAdType() != AdType.BANNER) {
            throw new AdvertisementException("노출형 광고는 수정할 내용이 없어요.", HttpStatus.BAD_REQUEST);
        }
        if (ad.getStatus() != AdStatus.PENDING_PAYMENT && ad.getStatus() != AdStatus.PAYMENT_FAILED
                && ad.getStatus() != AdStatus.ACTIVE) {
            throw new AdvertisementException("수정할 수 없는 상태예요.", HttpStatus.BAD_REQUEST);
        }

        return ad;
    }

    private AdvertisementResponse editAd(Advertisement ad, AdUpdateRequest request, List<String> keys) {
        if (request.getBannerCopyKey() != null || request.getTitle() != null || request.getDescription() != null) {
            BannerCopyContent copy = resolveBannerContent(
                    request.getBannerCopyKey(), request.getTitle(), request.getDescription());
            ad.setTitle(copy.title());
            ad.setDescription(copy.description());
        }
        if (request.getBannerMotionKey() != null) {
            ad.setBannerMotion(resolveBannerMotion(request.getBannerMotionKey()));
        }

        if (!keys.isEmpty()) {
            List<String> oldImageUrls = ad.getImageUrlList();
            ad.setImageUrlList(attachBanners(keys));
            oldImageUrls.forEach(image -> fileDeletionOutboxService.enqueue(image, "ADVERTISEMENT_IMAGE", ad.getId()));
        }
        log.info("Advertisement updated: adId={}", ad.getId());
        return AdvertisementResponse.fromEntity(ad);
    }

    /** 광고별 독립 잠금으로 결제·취소와 직렬화한다. */
    public void expireOverdueAds() {
        List<Advertisement> overdue = advertisementRepository
                .findByStatusAndEndDateBefore(AdStatus.ACTIVE, ServiceTime.today());
        overdue.forEach(ad -> adPaymentLedgerService.expire(ad.getId()));
        if (!overdue.isEmpty()) {
            log.info("Expired {} overdue advertisements", overdue.size());
        }
    }

    /** 지난 신청은 숨기되 결제 결과는 원장 대사가 끝날 때까지 미결로 보존한다. */
    public void cancelUnpaidOverdueAds() {
        List<Advertisement> stale = advertisementRepository.findByStatusInAndStartDateBefore(
                List.of(AdStatus.PENDING_PAYMENT, AdStatus.PAYMENT_FAILED), ServiceTime.today());
        stale.forEach(ad -> adPaymentLedgerService.expire(ad.getId()));
        if (!stale.isEmpty()) {
            log.info("Cancelled {} unpaid advertisements past their start date", stale.size());
        }
    }

    /** 본인 광고를 목록에서만 숨기며 금융 이력은 보존한다. */
    @Transactional
    public void removeAd(Long adId, Member owner) {
        Advertisement ad = adPaymentLedgerService.lockAdvertisement(adId);

        if (ad.getStore().getOwner() == null || !ad.getStore().getOwner().getId().equals(owner.getId())) {
            throw AdvertisementException.forbidden("본인 광고만 삭제할 수 있어요.");
        }

        boolean isDeletable = ad.getStatus() == AdStatus.EXPIRED
                || ad.getStatus() == AdStatus.CANCELLED
                || ad.getStatus() == AdStatus.REFUNDED
                || ad.getStatus() == AdStatus.SUSPENDED;

        if (!isDeletable) {
            throw new AdvertisementException("만료·취소·환불·중단 상태의 광고만 삭제할 수 있어요.", HttpStatus.BAD_REQUEST);
        }

        adPaymentLedgerService.requireResolvedForRemoval(adId);
        auditLogService.softDeleteAdvertisement(adId);
        log.info("Advertisement removed: adId={}, ownerId={}", adId, owner.getId());
    }

    /** 가게·광고 상태와 기간·지표 유형을 검증한 뒤 버퍼에 모은다. 가게의 지연 로딩 검증에는 읽기 트랜잭션이 필요하다. */
    @Transactional(readOnly = true)
    public void recordImpression(Long adId) {
        recordMetricIfEligible(adId, AdCounterBuffer.CounterType.IMPRESSION);
    }

    /** 배너 클릭 기록 — BANNER만 호출(BADGE는 프론트에서 자체적으로 호출 안 함) */
    @Transactional(readOnly = true)
    public void recordClick(Long adId) {
        recordMetricIfEligible(adId, AdCounterBuffer.CounterType.CLICK);
    }

    private void recordMetricIfEligible(Long adId, AdCounterBuffer.CounterType counterType) {
        if (adId == null || adId <= 0) {
            return;
        }
        advertisementRepository.findById(adId)
                .filter(ad -> isMetricEligible(ad, counterType))
                .ifPresent(ad -> adCounterBuffer.increment(ad.getId(), counterType));
    }

    /** 공개 호출이 실제 지표에 반영되기 위한 단일 정책 관문. */
    private boolean isMetricEligible(Advertisement ad, AdCounterBuffer.CounterType counterType) {
        if (ad.isDeleted()
                || ad.getStatus() != AdStatus.ACTIVE
                || !ad.isWithinDateRange()
                || ad.getStore() == null
                || ad.getStore().isDeleted()
                || ad.getStore().isSuspended()) {
            return false;
        }
        return switch (counterType) {
            case IMPRESSION -> ad.getAdType() == AdType.BADGE || ad.getAdType() == AdType.BANNER;
            case CLICK -> ad.getAdType() == AdType.BANNER;
        };
    }

    /**
     * 예약 한 건을 배너 광고 한 건에 귀속한다.
     *
     * <p>클릭 기록은 브라우저의 sessionStorage에만 있으므로 이것만으로 클릭 사실을 완전히 증명할 수는 없다.
     * 대신 공개 카운터 증가를 막고, 현재 로그인 회원의 최근 예약·같은 가게·현재 노출 중인 배너만
     * 원자적으로 한 번 귀속한다. 예약 전환 지표의 최소 신뢰 경계다.
     */
    @Transactional
    public void recordConversion(Long adId, Long reservationId, Member member) {
        Advertisement ad = advertisementRepository.findByIdForUpdate(adId)
                .orElseThrow(AdvertisementException::notFound);

        if (ad.isDeleted()
                || ad.getAdType() != AdType.BANNER
                || ad.getStatus() != AdStatus.ACTIVE
                || !ad.isWithinDateRange()) {
            throw new AdvertisementException("현재 노출 중인 배너 광고만 전환으로 기록할 수 있어요.",
                    HttpStatus.BAD_REQUEST);
        }

        // createdAt은 UTC 저장값이므로 ServiceTime.now()가 아니라 같은 저장 시계(LocalDateTime.now)를 쓴다.
        int claimed = reservationRepository.claimAdvertisementConversion(
                reservationId,
                member.getId(),
                ad.getStore().getId(),
                ad.getId(),
                LocalDateTime.now(Clock.systemDefaultZone()).minus(Duration.ofHours(24)),
                List.of(Reservation.ReservationStatus.PENDING, Reservation.ReservationStatus.CONFIRMED));

        if (claimed == 1) {
            // 전환은 귀속 UPDATE가 성공한 경우에만 바로 반영한다. 버퍼에 넣으면 귀속 실패 여부와
            // 카운터 증가를 같은 트랜잭션으로 묶을 수 없다.
            advertisementRepository.addConversionCount(ad.getId(), 1);
            return;
        }

        log.debug("Advertisement conversion ignored: adId={}, reservationId={}, memberId={}",
                adId, reservationId, member.getId());
    }

    /**
     * AdCounterBuffer에 쌓인 노출/클릭 카운터를 DB에 일괄 반영 (AdCounterFlushScheduler 전용).
     * adId별로 델타(누적 증가분)만 계산해서 "UPDATE ... SET count = count + delta" 한 방으로 처리 —
     * 광고 개수만큼만 UPDATE가 나가지, 이벤트 개수만큼 나가지 않는다.
     */
    @Transactional
    public void flushCounters() {
        Map<Long, LongAdder> impressions =
                adCounterBuffer.swapAndGet(AdCounterBuffer.CounterType.IMPRESSION);
        Map<Long, LongAdder> clicks =
                adCounterBuffer.swapAndGet(AdCounterBuffer.CounterType.CLICK);
        AtomicBoolean restored = new AtomicBoolean(false);
        Runnable restoreOnce = () -> {
            if (restored.compareAndSet(false, true)) {
                adCounterBuffer.restore(AdCounterBuffer.CounterType.IMPRESSION, impressions);
                adCounterBuffer.restore(AdCounterBuffer.CounterType.CLICK, clicks);
            }
        };
        try {
            // UPDATE 호출 뒤 실제 commit 단계에서 연결 오류나 deadlock victim 롤백이 발생할 수도 있다.
            // 메서드 안의 catch만으로는 그 시점을 볼 수 없으므로 트랜잭션 최종 상태까지 확인한다.
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        if (status != TransactionSynchronization.STATUS_COMMITTED) {
                            restoreOnce.run();
                        }
                    }
                });
            }
            flushBucket(impressions, advertisementRepository::addImpressionCount);
            flushBucket(clicks, advertisementRepository::addClickCount);
        } catch (RuntimeException e) {
            // 이 메서드의 트랜잭션은 전부 롤백된다. 교체한 두 버킷도 함께 되돌려야
            // 다음 주기에 정확히 한 번 다시 반영되고, 부분 성공처럼 보이지 않는다.
            restoreOnce.run();
            throw e;
        }
    }

    private void flushBucket(Map<Long, LongAdder> bucket, BiConsumer<Long, Long> updater) {
        bucket.forEach((adId, adder) -> {
            long delta = adder.sum();
            if (delta > 0) {
                updater.accept(adId, delta);
            }
        });
    }
}
