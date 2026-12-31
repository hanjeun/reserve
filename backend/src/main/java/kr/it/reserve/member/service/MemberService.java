package kr.it.reserve.member.service;

import kr.it.reserve.business.repository.BusinessVerificationRepository;
import kr.it.reserve.community.repository.CommunityCommentRepository;
import kr.it.reserve.community.repository.CommunityPostRepository;
import kr.it.reserve.community.repository.PostLikeRepository;
import kr.it.reserve.config.jwt.repository.RefreshTokenRepository;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkOutboxService;
import kr.it.reserve.config.updates.AccountUpdateInvalidations;
import kr.it.reserve.email.service.EmailVerificationService;
import kr.it.reserve.email.repository.EmailVerificationRepository;
import kr.it.reserve.favorite.repository.FavoriteRepository;
import kr.it.reserve.global.common.EmailAddress;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.security.PwnedPasswordChecker;
import kr.it.reserve.global.security.PasswordPolicy;
import kr.it.reserve.member.dto.LocationUpdateRequest;
import kr.it.reserve.member.dto.MemberResponse;
import kr.it.reserve.member.dto.MemberSignupRequest;
import kr.it.reserve.member.dto.MemberUpdateRequest;
import kr.it.reserve.member.dto.PasswordChangeRequest;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.MarketingConsentHistory;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.event.MemberWithdrawn;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.member.repository.MarketingConsentHistoryRepository;
import kr.it.reserve.member.repository.PasswordResetTokenRepository;
import kr.it.reserve.promotion.repository.PromotionRepository;
import kr.it.reserve.payment.repository.PaymentRepository;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.lifecycle.service.DataLifecycleGuard;
import kr.it.reserve.lifecycle.dto.MemberWithdrawalReadiness;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import kr.it.reserve.file.service.UploadTransactions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

@Slf4j
@RequiredArgsConstructor
@Service
public class MemberService {
    private static final String PROFILE_IMAGE_DELETION_SOURCE = "MEMBER_PROFILE_IMAGE";

    private final MemberRepository memberRepository;
    private final RateLimiter rateLimiter;
    private final RefreshTokenRepository refreshTokenRepository;
    @org.springframework.beans.factory.annotation.Autowired private kr.it.reserve.member.mfa.MfaService mfa;
    private final PasswordEncoder bCryptPasswordEncoder;
    private final EmailVerificationService emailVerificationService;
    private final FavoriteRepository favoriteRepository;
    private final PromotionRepository promotionRepository;
    private final PaymentRepository paymentRepository;
    private final ReservationRepository reservationRepository;
    private final CommunityPostRepository communityPostRepository;
    private final CommunityCommentRepository communityCommentRepository;
    private final PostLikeRepository postLikeRepository;
    private final FileStorageService fileStorageService;
    private final FileDeletionOutboxService fileDeletionOutboxService;
    private final BusinessVerificationRepository businessVerificationRepository;
    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final EmailVerificationRepository emailVerificationRepository;
    private final DataLifecycleGuard dataLifecycleGuard;
    private final OAuthUnlinkOutboxService oAuthUnlinkOutboxService;
    @Autowired(required = false)
    private AccountUpdateInvalidations contentUpdates;
    private final PwnedPasswordChecker pwnedPasswordChecker;
    private final MarketingConsentHistoryRepository marketingConsentHistoryRepository;
    @Autowired(required = false)
    private MarketingConsentRecorder consentRecorder;
    private final ApplicationEventPublisher events;
    private final UploadTransactions uploads;

    /**
     * 유출 비밀번호 거부 문구. 회원가입·비밀번호 변경에서 같은 문구를 쓴다.
     * "몇 번 유출됐는지"는 알려주지 않는다 — 사용자가 할 수 있는 행동이 바뀌지 않는데
     * 숫자만 크면 불안만 준다.
     */
    private static final String PWNED_PASSWORD_MESSAGE =
            "다른 사이트에서 유출된 적이 있는 비밀번호예요. 다른 비밀번호를 사용해주세요.";

    public record SignupResult(Long memberId, LocalDate marketingConsentOn) {}
    public record AgreementResult(boolean marketingAgreed, LocalDate marketingConsentOn) {}

    @Transactional
    public SignupResult join(MemberSignupRequest signupRequest) {
        // 서버 측 필수 약관 동의 검증 (프론트 우회 방어)
        if (!signupRequest.isTermsAgreed()) {
            throw new MemberException("필수 약관에 동의해주세요.", HttpStatus.BAD_REQUEST);
        }

        requireValidPassword(signupRequest.getPassword());
        if (!PasswordPolicy.matches(signupRequest.getPassword(), signupRequest.getPasswordConfirm())) {
            throw new MemberException(PasswordPolicy.MISMATCH_MESSAGE, HttpStatus.BAD_REQUEST);
        }

        String email = EmailAddress.normalize(signupRequest.getEmail());
        if (memberRepository.findByEmail(email).isPresent()) {
            throw MemberException.conflict("이미 사용 중인 이메일이에요.");
        }

        if (!emailVerificationService.isEmailVerified(email)) {
            throw new MemberException("이메일 인증이 필요해요.", HttpStatus.BAD_REQUEST);
        }

        // 유출 리스트 검사는 마지막에 둔다 — 이메일 중복·인증처럼 서버 안에서 끝나는 검증을
        // 먼저 통과시켜야, 어차피 거절될 요청에 외부 API 호출을 낭비하지 않는다.
        if (pwnedPasswordChecker.isPwned(signupRequest.getPassword())) {
            throw new MemberException(PWNED_PASSWORD_MESSAGE, HttpStatus.BAD_REQUEST);
        }

        String encodedPassword = bCryptPasswordEncoder.encode(signupRequest.getPassword());
        // 외부 비밀번호 확인 뒤 코드 검증과 같은 DB 잠금 안에서 만료를 다시 확인한다.
        emailVerificationService.consumeVerifiedEmail(email, signupRequest.getVerificationTicket());
        Member signup = Member.builder()
                .name(signupRequest.getName())
                .email(email)
                .securityContactEmail(email)
                .password(encodedPassword)
                .role(Role.USER)
                .provider(AuthProvider.LOCAL)
                .termsAgreed(true)
                .marketingAgreed(signupRequest.isMarketingAgreed())
                .build();
        signup.confirmMailAddress(email);
        Member member = memberRepository.save(signup);
        LocalDate recorded = recordMarketingConsent(member, signupRequest.isMarketingAgreed(),
                MarketingConsentHistory.Source.LOCAL_SIGNUP);
        return new SignupResult(member.getId(), recorded);
    }

    public Member findById(Long id) {
        return memberRepository.findByIdAndDeletedAtIsNull(id)
                .orElseThrow(MemberException::notFound);
    }

    private Member findByIdForUpdate(Long id) {
        return memberRepository.findActiveByIdForUpdate(id)
                .orElseThrow(MemberException::notFound);
    }

    public MemberResponse getMemberResponse(Long id) {
        return MemberResponse.fromEntity(findById(id));
    }

    public Member findByEmail(String email) {
        return lookupEmail(email).orElseThrow(MemberException::notFound);
    }

    /** 가입 여부를 응답으로 드러내지 않는 호출부가 동일 응답을 만들 수 있도록 미존재 시 null을 반환한다. */
    public Member findByEmailOrNull(String email) {
        return lookupEmail(email).orElse(null);
    }

    private Optional<Member> lookupEmail(String email) {
        String key = EmailAddress.normalize(email);
        if (key.isBlank()) return Optional.empty();
        // DB 정렬 규칙에서 악센트 등 다른 문자까지 같은 주소로 취급할 수 있어요.
        return memberRepository.findByEmailAndDeletedAtIsNull(key)
                .filter(member -> member.getEmail() != null && member.getEmail().toLowerCase(Locale.ROOT).equals(key));
    }

    @Transactional
    public MemberResponse updateMember(Long memberId, MemberUpdateRequest request) {
        log.info("Member updated: memberId={}", memberId);
        Member member = findByIdForUpdate(memberId);

        if (request.getName() != null && !request.getName().isEmpty()) {
            member.setName(request.getName());
        }

        if (request.getEmailNotificationEnabled() != null) {
            member.setEmailNotificationEnabled(request.getEmailNotificationEnabled());
        }

        Member updated = memberRepository.save(member);
        log.info("Member update completed: memberId={}", memberId);

        return MemberResponse.fromEntity(updated);
    }

    @Transactional
    public void changePassword(Long memberId, PasswordChangeRequest request) {
        Member member = findByIdForUpdate(memberId);
        // 이전 API도 같은 회원 축을 지나며 IP 변경으로 재인증 제한을 우회할 수 없다.
        if (!rateLimiter.tryConsume("login-method:member:" + memberId, RateLimiter.Policy.LOGIN_METHOD_CHANGE))
            throw new MemberException("시도가 너무 많아요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        if (member.getPassword() == null) {
            throw new MemberException("이메일 로그인을 먼저 설정해주세요.", HttpStatus.FORBIDDEN);
        }
        if (!bCryptPasswordEncoder.matches(request.getCurrentPassword(), member.getPassword())) {
            throw new MemberException("현재 비밀번호가 일치하지 않아요.", HttpStatus.BAD_REQUEST);
        }
        requireValidPassword(request.getNewPassword());
        if (!PasswordPolicy.matches(request.getNewPassword(), request.getNewPasswordConfirm())) {
            throw new MemberException(PasswordPolicy.MISMATCH_MESSAGE, HttpStatus.BAD_REQUEST);
        }
        if (bCryptPasswordEncoder.matches(request.getNewPassword(), member.getPassword())) {
            throw new MemberException("현재 비밀번호와 다른 비밀번호를 사용해주세요.", HttpStatus.BAD_REQUEST);
        }
        if (pwnedPasswordChecker.isPwned(request.getNewPassword())) {
            throw new MemberException(PWNED_PASSWORD_MESSAGE, HttpStatus.BAD_REQUEST);
        }

        mfa.consumeSensitive(member, kr.it.reserve.member.mfa.MfaService.SensitiveAction.CHANGE);
        member.setPassword(bCryptPasswordEncoder.encode(request.getNewPassword()));
        member.rotateAuthVersion();
        refreshTokenRepository.deleteByMemberId(memberId);
        passwordResetTokenRepository.invalidateForEmail(member.getEmail());
        log.info("Member password changed and sessions invalidated: memberId={}", memberId);
    }

    private void requireValidPassword(String password) {
        String violation = PasswordPolicy.violation(password);
        if (violation != null) {
            throw new MemberException(violation, HttpStatus.BAD_REQUEST);
        }
    }

    @Transactional
    public MemberResponse deleteProfileImage(Long memberId) {
        log.info("Profile image deleted: memberId={}", memberId);
        Member member = findByIdForUpdate(memberId);
        String oldImage = member.getProfileImage();

        member.setProfileImage(null);
        member.setProfileImageLocked(true);
        Member updated = memberRepository.save(member);
        fileDeletionOutboxService.enqueue(oldImage, PROFILE_IMAGE_DELETION_SOURCE, memberId);
        log.info("Profile image delete completed: memberId={}", memberId);
        if (contentUpdates != null) contentUpdates.avatarChanged();
        return MemberResponse.fromEntity(updated);
    }

    @Transactional(propagation = Propagation.NEVER)
    public MemberResponse updateProfileImage(Long memberId, MultipartFile image) {
        var version = uploads.inspect(() -> eligibleForPhoto(findById(memberId)).getAuthVersion());
        String key = fileStorageService.stageProfileImage(image, FileStoragePaths.userProfile(memberId));
        if (key == null) throw kr.it.reserve.global.error.FileException.invalid("업로드할 사진을 선택해주세요.");
        return uploads.write(() -> saveProfileImage(memberId, version, key));
    }

    private Member eligibleForPhoto(Member member) {
        if (member.isSuspended() || member.isAccountProtected()) throw MemberException.notFound();
        return member;
    }

    private MemberResponse saveProfileImage(Long memberId, int version, String key) {
        Member member = eligibleForPhoto(findByIdForUpdate(memberId));
        if (member.getAuthVersion() != version) throw MemberException.notFound();
        String oldImage = member.getProfileImage();
        uploads.attach(key);
        member.setProfileImage(fileStorageService.getPublicUrl(key));
        member.setProfileImageLocked(true);
        Member updated = memberRepository.save(member);
        fileDeletionOutboxService.enqueue(oldImage, PROFILE_IMAGE_DELETION_SOURCE, memberId);
        log.info("Profile image update completed: memberId={}", memberId);
        if (contentUpdates != null) contentUpdates.avatarChanged();
        return MemberResponse.fromEntity(updated);
    }

    /**
     * 마케팅 수신 동의 토글 (선택 동의 — 가입 후 언제든 변경 가능).
     * 현재 상태는 Member 플래그에, 변경 증거는 append-only marketing_consent_history에 남긴다.
     */
    @Transactional
    public MemberResponse updateMarketingConsent(Long memberId, boolean marketingAgreed) {
        Member member = findByIdForUpdate(memberId);
        if (member.isMarketingAgreed() == marketingAgreed) {
            return MemberResponse.fromEntity(member);
        }
        member.setMarketingAgreed(marketingAgreed);
        Member updated = memberRepository.save(member);
        LocalDate recorded = recordMarketingConsent(updated, marketingAgreed, MarketingConsentHistory.Source.SETTINGS);
        return MemberResponse.fromEntity(updated, recorded);
    }

    /** 회원 위치는 카카오 주소 검색 결과를 저장해요. 좌표만 보내는 기존 요청은 주소를 보존해요. */
    @Transactional
    public MemberResponse updateLocation(Long memberId, LocationUpdateRequest request) {
        Member member = findByIdForUpdate(memberId);

        member.setLatitude(request.getLatitude());
        member.setLongitude(request.getLongitude());

        if (hasText(request.getAddress())) member.setLocationAddress(request.getAddress());
        // 전체 주소를 저장할 때는 이전 주소의 우편번호와 동·호수가 섞이지 않아야 해요.
        if (request.isReplaceAddress() && request.isAddressSelectionComplete()) {
            member.setLocationZipCode(hasText(request.getZipCode()) ? request.getZipCode() : null);
            member.setLocationAddressDetail(hasText(request.getAddressDetail()) ? request.getAddressDetail() : null);
        } else {
            if (hasText(request.getZipCode())) member.setLocationZipCode(request.getZipCode());
            if (hasText(request.getAddressDetail())) member.setLocationAddressDetail(request.getAddressDetail());
        }

        return MemberResponse.fromEntity(memberRepository.save(member));
    }

    private boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    /**
     * 소셜 로그인 신규 가입 시 약관 동의 처리.
     * termsAgreed(필수)는 항상 true로 세팅, marketingAgreed(선택)는 사용자 선택값 반영.
     */
    @Transactional
    public AgreementResult agreeTerms(Long memberId, boolean marketingAgreed) {
        Member member = findByIdForUpdate(memberId);
        // 늦게 도착한 가입 요청이 설정에서 이미 철회한 동의를 되살리지 않아요.
        if (member.isTermsAgreed()) {
            if (member.isMarketingAgreed() != marketingAgreed) {
                throw new MemberException("이미 가입을 마쳤어요. 수신 여부는 마이페이지에서 변경해주세요.", HttpStatus.CONFLICT);
            }
            return new AgreementResult(marketingAgreed, null);
        }
        member.setTermsAgreed(true);
        member.setMarketingAgreed(marketingAgreed);
        LocalDate recorded = recordMarketingConsent(member, marketingAgreed, MarketingConsentHistory.Source.SOCIAL_SIGNUP);
        return new AgreementResult(marketingAgreed, recorded);
    }

    private LocalDate recordMarketingConsent(
            Member member,
            boolean agreed,
            MarketingConsentHistory.Source source) {
        var history = marketingConsentHistoryRepository.save(MarketingConsentHistory.create(member, agreed, source));
        if (consentRecorder != null) consentRecorder.record(history);
        return MarketingConsentHistory.consentDay(history.getCreatedAt());
    }

    @Transactional(readOnly = true)
    public MemberWithdrawalReadiness getWithdrawalReadiness(Long memberId) {
        findById(memberId);
        return dataLifecycleGuard.inspectMember(memberId);
    }

    @Transactional
    public void deleteMember(Long memberId) {
        log.info("Member withdrawal started: memberId={}", memberId);
        Member member = findByIdForUpdate(memberId);
        if (!paymentRepository.findUnresolvedRefundPaymentIdsForUpdate(memberId).isEmpty()) {
            throw new MemberException("회원 탈퇴 전에 미결 항목을 처리해주세요. 환불 확인이 필요해요.", HttpStatus.CONFLICT);
        }
        dataLifecycleGuard.requireMemberWithdrawalAllowed(memberId);

        String originalEmail = member.getEmail();
        String profileImage = member.getProfileImage();

        if (member.isOAuthUser()) {
            oAuthUnlinkOutboxService.enqueue(
                    member.getId(), member.getProvider(), member.getOauthAccessToken());
        }

        fileDeletionOutboxService.enqueue(profileImage, PROFILE_IMAGE_DELETION_SOURCE, memberId);
        businessVerificationRepository.findByMemberOrderByCreatedAtDesc(member).forEach(verification ->
                fileDeletionOutboxService.enqueue(
                        verification.getLicenseImageKey(),
                        "BUSINESS_LICENSE_IMAGE",
                        verification.getId()));

        // 개인화·커뮤니티는 제거하고 소식은 즉시 비공개 후 30일 파기한다. 예약·결제·환불·후기·문의·채팅은
        // 거래/분쟁 이력과 FK를 보존하되 아래 회원 행을 비식별화해 개인을 식별하지 못하게 한다.
        favoriteRepository.deleteByMemberId(memberId);
        promotionRepository.softDeleteByMemberId(memberId, LocalDateTime.now(ZoneOffset.UTC));

        List<Long> postIds = communityPostRepository.findPostIdsByAuthorId(memberId);
        if (!postIds.isEmpty()) {
            postLikeRepository.deleteByPostIds(postIds);
            communityCommentRepository.deleteByPostIds(postIds);
        }

        postLikeRepository.deleteByMemberId(memberId);
        communityCommentRepository.deleteByAuthorId(memberId);
        communityPostRepository.deleteByAuthorId(memberId);
        businessVerificationRepository.deleteByMemberId(memberId);

        reservationRepository.clearSpecialRequestsByMemberId(memberId);
        paymentRepository.anonymizeBuyerByMemberId(memberId);

        refreshTokenRepository.deleteByMemberId(memberId);
        if (mfa != null) mfa.erase(memberId);
        passwordResetTokenRepository.deleteByEmail(originalEmail);
        emailVerificationRepository.deleteByEmail(originalEmail);

        // 일괄 정리로 영속성 문맥이 비워지므로 잠금이 유지된 회원을 다시 조회해 변경한다.
        findByIdForUpdate(memberId).withdraw("withdrawn-" + memberId + "@reserve.invalid");
        events.publishEvent(new MemberWithdrawn(memberId));
        log.info("Member withdrawal completed: memberId={}", memberId);
    }
}
